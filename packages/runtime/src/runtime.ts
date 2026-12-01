import {
  dispatchKernelState,
  executeCommand,
  validateWorkspace,
  type InvariantViolation,
} from "@panefold/kernel";
import {
  commandId,
  createKernelState,
  isWorkspaceCommandType,
  type CommandEnvelope,
  type CommandHistoryMode,
  type CommandId,
  type CommandOrigin,
  type CommittedTransaction,
  type EffectIntentId,
  type KernelResult,
  type KernelStateResult,
  type WorkspaceCommand,
  type WorkspaceCommandType,
  type WorkspaceKernelState,
  type WorkspaceSnapshot,
} from "@panefold/model";

import { evaluatePolicies, type WorkspacePolicy } from "./policy";
import {
  createPostCommitEffectController,
  type PostCommitEffectController,
  type PostCommitEffectFailure,
  type PostCommitEffectPort,
  type PostCommitEffectReceipt,
  type PostCommitEffectRetryResult,
} from "./post-commit-effects";
import type { Equality, WorkspaceSelector } from "./selectors";

export interface DispatchOptions {
  readonly origin?: CommandOrigin;
  readonly label?: string;
  readonly baseRevision?: WorkspaceSnapshot["revision"];
  /**
   * Use `barrier` only when a structural platform transition cannot be
   * recreated by semantic redo. Successful barriers clear undo/redo history.
   */
  readonly history?: CommandHistoryMode;
}

export type RuntimeDispatchReceipt =
  | {
      readonly status: "committed";
      readonly commandId: CommandId;
      readonly result: Extract<KernelStateResult, { readonly ok: true }>;
    }
  | {
      readonly status: "rejected";
      readonly commandId: CommandId;
      readonly result: Extract<KernelStateResult, { readonly ok: false }>;
      /** Present when the runtime, rather than the kernel, rejected dispatch. */
      readonly runtimeCode?: RuntimeRejectionCode;
    }
  | {
      readonly status: "queued";
      readonly commandId: CommandId;
    };

export interface WorkspaceRuntimeOptions {
  readonly initialSnapshot: WorkspaceSnapshot;
  readonly historyLimit?: number;
  readonly transactionLimit?: number;
  readonly notificationErrorLimit?: number;
  /** Maximum commands waiting while commit observers are being notified. */
  readonly queueLimit?: number;
  /** Maximum queued commands processed after one top-level dispatch. */
  readonly queueDrainLimit?: number;
  /** Opt-in because retained exception objects may contain application secrets. */
  readonly retainSubscriberErrorCause?: boolean;
  readonly policies?: readonly WorkspacePolicy[];
  readonly createCommandId?: () => CommandId;
  /**
   * Observes isolated subscriber failures. An exception thrown by this hook is
   * also contained because notification reporting cannot invalidate a commit.
   */
  readonly onSubscriberError?: (failure: SubscriberNotificationFailure) => void;
  /** Receives one redacted fail-closed record when structural execution defects. */
  readonly onStructuralFailure?: (failure: RuntimeStructuralFailure) => void;
  /** Bounds transaction summaries retained in a structural reproduction. */
  readonly structuralReproductionTransactionLimit?: number;
  /**
   * Optional operational sink for immutable intents published after commit,
   * synchronous observers, and the current notification queue drain.
   */
  readonly postCommitEffects?: PostCommitEffectPort;
  /** Bounds recent receipts and their in-memory duplicate-suppression window. */
  readonly postCommitEffectReceiptLimit?: number;
  /** Bounds concurrently pending deliveries; additional intents fail visibly. */
  readonly postCommitEffectPendingLimit?: number;
  /** Opt-in because retained operational errors may contain application data. */
  readonly retainPostCommitEffectErrorCause?: boolean;
  /** An observational hook whose own exceptions are contained. */
  readonly onPostCommitEffectError?: (failure: PostCommitEffectFailure) => void;
}

export type SubscriberChannel = "snapshot" | "transaction";

export type RuntimeQueueRejectionCode = "QUEUE_CAPACITY_EXCEEDED" | "QUEUE_DRAIN_BUDGET_EXCEEDED";

export type RuntimeRejectionCode = RuntimeQueueRejectionCode | "STRUCTURAL_MUTATION_FROZEN";

export interface RedactedTransactionSummary {
  readonly origin: CommandOrigin;
  readonly commandType: WorkspaceCommandType;
  readonly previousRevision: string;
  readonly revision: string;
  readonly patchKinds: readonly string[];
}

export interface RuntimeStructuralReproduction {
  readonly schemaVersion: 1;
  readonly detectedAtRevision: string;
  readonly defectKind: "invariant-rejection" | "internal-exception";
  readonly commandType: WorkspaceCommandType | "unknown";
  readonly commandOrigin: CommandOrigin;
  readonly causeName: string;
  readonly workspaceCounts: {
    readonly panels: number;
    readonly groups: number;
    readonly nodes: number;
    readonly surfaces: number;
    readonly recoverableClosedPanels: number;
  };
  readonly recentTransactions: readonly RedactedTransactionSummary[];
}

export interface RuntimeStructuralFailure {
  readonly code: "STRUCTURAL_MUTATION_FROZEN";
  readonly revision: WorkspaceSnapshot["revision"];
  readonly reproduction: RuntimeStructuralReproduction;
}

export interface SubscriberNotificationFailure {
  readonly channel: SubscriberChannel;
  readonly listenerIndex: number;
  readonly transactionId: CommandId;
  readonly revision: WorkspaceSnapshot["revision"];
  readonly cause: unknown;
}

export class InvalidInitialWorkspaceError extends Error {
  public override readonly name = "InvalidInitialWorkspaceError";

  public constructor(public readonly violations: readonly InvariantViolation[]) {
    const summary = violations
      .slice(0, 3)
      .map((violation) => `${violation.code} at ${violation.path}: ${violation.message}`)
      .join("; ");
    const remainder = Math.max(0, violations.length - 3);
    super(
      `Initial workspace violates ${String(violations.length)} invariant${
        violations.length === 1 ? "" : "s"
      }: ${summary}${remainder === 0 ? "" : `; and ${String(remainder)} more`}`,
    );
  }
}

export interface WorkspaceRuntime {
  /** Bound callbacks suitable for useSyncExternalStore. */
  readonly getSnapshot: () => WorkspaceSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  subscribeTransactions(listener: (transaction: CommittedTransaction) => void): () => void;
  subscribeSelector<Value>(
    selector: WorkspaceSelector<Value>,
    listener: (value: Value) => void,
    equality?: Equality<Value>,
  ): () => void;
  dispatch(command: WorkspaceCommand, options?: DispatchOptions): RuntimeDispatchReceipt;
  preview(command: WorkspaceCommand, options?: DispatchOptions): KernelResult;
  undo(): RuntimeDispatchReceipt;
  redo(): RuntimeDispatchReceipt;
  canUndo(): boolean;
  canRedo(): boolean;
  getTransactions(): readonly CommittedTransaction[];
  getSubscriberErrors(): readonly SubscriberNotificationFailure[];
  getPostCommitEffectReceipts(): readonly PostCommitEffectReceipt[];
  retryPostCommitEffect(effectId: EffectIntentId): Promise<PostCommitEffectRetryResult>;
  flushPostCommitEffects(): Promise<void>;
  getStructuralFailure(): RuntimeStructuralFailure | undefined;
  dispose(): void;
}

interface QueuedEnvelope {
  readonly envelope: CommandEnvelope;
}

type StructuralDefect =
  | { readonly kind: "invariant-rejection" }
  | { readonly kind: "internal-exception"; readonly cause: unknown };

const DEFAULT_HISTORY_LIMIT = 200;
const DEFAULT_TRANSACTION_LIMIT = 200;
const DEFAULT_NOTIFICATION_ERROR_LIMIT = 100;
const DEFAULT_QUEUE_LIMIT = 1_000;
const DEFAULT_QUEUE_DRAIN_LIMIT = 1_000;
const DEFAULT_STRUCTURAL_REPRODUCTION_TRANSACTION_LIMIT = 32;

export function createWorkspaceRuntime(options: WorkspaceRuntimeOptions): WorkspaceRuntime {
  return new WorkspaceRuntimeImpl(options);
}

class WorkspaceRuntimeImpl implements WorkspaceRuntime {
  #state: WorkspaceKernelState;
  readonly #listeners = new Set<() => void>();
  readonly #transactionListeners = new Set<(transaction: CommittedTransaction) => void>();
  readonly #queue: QueuedEnvelope[] = [];
  readonly #transactions: CommittedTransaction[] = [];
  readonly #subscriberErrors: SubscriberNotificationFailure[] = [];
  readonly #policies: readonly WorkspacePolicy[];
  readonly #createCommandId: () => CommandId;
  readonly #onSubscriberError: ((failure: SubscriberNotificationFailure) => void) | undefined;
  readonly #onStructuralFailure: ((failure: RuntimeStructuralFailure) => void) | undefined;
  readonly #transactionLimit: number;
  readonly #notificationErrorLimit: number;
  readonly #queueLimit: number;
  readonly #queueDrainLimit: number;
  readonly #retainSubscriberErrorCause: boolean;
  readonly #structuralReproductionTransactionLimit: number;
  readonly #postCommitEffectController: PostCommitEffectController | undefined;
  #queueDrainRemaining: number | undefined;
  #draining = false;
  #notifying = false;
  #disposed = false;
  #structuralFailure: RuntimeStructuralFailure | undefined;

  public constructor(options: WorkspaceRuntimeOptions) {
    const historyLimit = validatedLimit(
      options.historyLimit,
      DEFAULT_HISTORY_LIMIT,
      "historyLimit",
    );
    this.#transactionLimit = validatedLimit(
      options.transactionLimit,
      DEFAULT_TRANSACTION_LIMIT,
      "transactionLimit",
    );
    this.#notificationErrorLimit = validatedLimit(
      options.notificationErrorLimit,
      DEFAULT_NOTIFICATION_ERROR_LIMIT,
      "notificationErrorLimit",
    );
    this.#queueLimit = validatedLimit(options.queueLimit, DEFAULT_QUEUE_LIMIT, "queueLimit");
    this.#queueDrainLimit = validatedLimit(
      options.queueDrainLimit,
      DEFAULT_QUEUE_DRAIN_LIMIT,
      "queueDrainLimit",
    );
    this.#retainSubscriberErrorCause = options.retainSubscriberErrorCause ?? false;
    this.#structuralReproductionTransactionLimit = validatedLimit(
      options.structuralReproductionTransactionLimit,
      DEFAULT_STRUCTURAL_REPRODUCTION_TRANSACTION_LIMIT,
      "structuralReproductionTransactionLimit",
    );
    const violations = validateWorkspace(options.initialSnapshot);
    if (violations.length > 0) {
      // Initial state is a trust boundary. Do not canonicalize it silently:
      // callers must consciously repair or migrate invalid input first.
      throw new InvalidInitialWorkspaceError(violations);
    }
    this.#state = createKernelState(options.initialSnapshot, historyLimit);
    this.#policies = Object.freeze([...(options.policies ?? [])]);
    this.#createCommandId = options.createCommandId ?? defaultCreateCommandId;
    this.#onSubscriberError = options.onSubscriberError;
    this.#onStructuralFailure = options.onStructuralFailure;
    this.#postCommitEffectController =
      options.postCommitEffects === undefined
        ? undefined
        : createPostCommitEffectController({
            port: options.postCommitEffects,
            ...(options.postCommitEffectReceiptLimit === undefined
              ? {}
              : { receiptLimit: options.postCommitEffectReceiptLimit }),
            ...(options.retainPostCommitEffectErrorCause === undefined
              ? {}
              : { retainErrorCause: options.retainPostCommitEffectErrorCause }),
            ...(options.postCommitEffectPendingLimit === undefined
              ? {}
              : { pendingLimit: options.postCommitEffectPendingLimit }),
            ...(options.onPostCommitEffectError === undefined
              ? {}
              : { onError: options.onPostCommitEffectError }),
          });
  }

  public getSnapshot = (): WorkspaceSnapshot => this.#state.snapshot;

  public subscribe = (listener: () => void): (() => void) => {
    this.#assertLive();
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  public subscribeTransactions(listener: (transaction: CommittedTransaction) => void): () => void {
    this.#assertLive();
    this.#transactionListeners.add(listener);
    return () => this.#transactionListeners.delete(listener);
  }

  public subscribeSelector<Value>(
    selector: WorkspaceSelector<Value>,
    listener: (value: Value) => void,
    equality: Equality<Value> = Object.is,
  ): () => void {
    let previous = selector(this.#state.snapshot);
    return this.subscribe(() => {
      const next = selector(this.#state.snapshot);
      if (!equality(previous, next)) {
        previous = next;
        listener(next);
      }
    });
  }

  public dispatch(
    command: WorkspaceCommand,
    options: DispatchOptions = {},
  ): RuntimeDispatchReceipt {
    this.#assertLive();
    const envelope = this.#envelope(command, options);
    if (this.#notifying) {
      return this.#enqueue(envelope);
    }

    this.#queueDrainRemaining = this.#queueDrainLimit;
    try {
      const receipt = this.#apply(envelope);
      this.#drainQueue();
      return receipt;
    } finally {
      if (!this.#draining) {
        this.#queueDrainRemaining = undefined;
      }
    }
  }

  public preview(command: WorkspaceCommand, options: DispatchOptions = {}): KernelResult {
    this.#assertLive();
    const envelope = this.#envelope(command, options);
    if (this.#structuralFailure !== undefined) {
      return { ok: false, error: this.#structuralFrozenError(envelope) };
    }
    try {
      const policy = evaluatePolicies(this.#state.snapshot, envelope, this.#policies);
      if (!policy.ok) {
        return { ok: false, error: policy.error };
      }
      const result = executeCommand(this.#state.snapshot, {
        ...envelope,
        command: policy.command,
      });
      if (!result.ok && result.error.code === "INVARIANT_VIOLATION") {
        const receipt = this.#freezeStructuralMutation(envelope, {
          kind: "invariant-rejection",
        });
        return { ok: false, error: receipt.result.error };
      }
      return result;
    } catch (cause) {
      const receipt = this.#freezeStructuralMutation(envelope, {
        kind: "internal-exception",
        cause,
      });
      return { ok: false, error: receipt.result.error };
    }
  }

  public undo(): RuntimeDispatchReceipt {
    return this.dispatch(
      { type: "undo-workspace-operation" },
      { origin: "history", label: "Undo workspace operation" },
    );
  }

  public redo(): RuntimeDispatchReceipt {
    return this.dispatch(
      { type: "redo-workspace-operation" },
      { origin: "history", label: "Redo workspace operation" },
    );
  }

  public canUndo(): boolean {
    return this.#structuralFailure === undefined && this.#state.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.#structuralFailure === undefined && this.#state.redoStack.length > 0;
  }

  public getTransactions(): readonly CommittedTransaction[] {
    return Object.freeze([...this.#transactions]);
  }

  public getSubscriberErrors(): readonly SubscriberNotificationFailure[] {
    return Object.freeze([...this.#subscriberErrors]);
  }

  public getPostCommitEffectReceipts(): readonly PostCommitEffectReceipt[] {
    return this.#postCommitEffectController?.getReceipts() ?? Object.freeze([]);
  }

  public retryPostCommitEffect(effectId: EffectIntentId): Promise<PostCommitEffectRetryResult> {
    return (
      this.#postCommitEffectController?.retry(effectId) ??
      Promise.resolve({ status: "rejected", reason: "NOT_FOUND" })
    );
  }

  public flushPostCommitEffects(): Promise<void> {
    return this.#postCommitEffectController?.flush() ?? Promise.resolve();
  }

  public getStructuralFailure(): RuntimeStructuralFailure | undefined {
    return this.#structuralFailure;
  }

  public dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#postCommitEffectController?.dispose();
    this.#listeners.clear();
    this.#transactionListeners.clear();
    this.#subscriberErrors.length = 0;
    this.#queue.length = 0;
    this.#queueDrainRemaining = 0;
  }

  #envelope(command: WorkspaceCommand, options: DispatchOptions): CommandEnvelope {
    const baseRevision = options.baseRevision;
    return {
      id: this.#createCommandId(),
      origin: options.origin ?? "application",
      label: options.label ?? labelForCommand(command),
      ...(baseRevision === undefined ? {} : { baseRevision }),
      ...(options.history === undefined ? {} : { history: options.history }),
      command,
    };
  }

  #apply(rawEnvelope: CommandEnvelope): RuntimeDispatchReceipt {
    if (this.#structuralFailure !== undefined) return this.#structuralFrozenReceipt(rawEnvelope);
    try {
      const policy = evaluatePolicies(this.#state.snapshot, rawEnvelope, this.#policies);
      if (!policy.ok) {
        const result: Extract<KernelStateResult, { readonly ok: false }> = {
          ok: false,
          state: this.#state,
          error: policy.error,
        };
        return { status: "rejected", commandId: rawEnvelope.id, result };
      }

      const envelope: CommandEnvelope = { ...rawEnvelope, command: policy.command };
      const result = dispatchKernelState(this.#state, envelope);
      if (!result.ok) {
        if (result.error.code === "INVARIANT_VIOLATION") {
          return this.#freezeStructuralMutation(envelope, {
            kind: "invariant-rejection",
          });
        }
        return { status: "rejected", commandId: envelope.id, result };
      }

      this.#state = result.state;
      this.#transactions.push(result.transaction);
      if (this.#transactions.length > this.#transactionLimit) {
        this.#transactions.splice(0, this.#transactions.length - this.#transactionLimit);
      }

      this.#notifySubscribers(result.transaction);
      for (const intent of result.transaction.effects) {
        // Delivery starts in a microtask. The canonical commit and all current
        // synchronous observers therefore finish before operational code runs.
        void this.#postCommitEffectController?.submit(intent, result.transaction);
      }
      return { status: "committed", commandId: envelope.id, result };
    } catch (cause) {
      return this.#freezeStructuralMutation(rawEnvelope, {
        kind: "internal-exception",
        cause,
      });
    }
  }

  #freezeStructuralMutation(
    envelope: CommandEnvelope,
    defect: StructuralDefect,
  ): Extract<RuntimeDispatchReceipt, { readonly status: "rejected" }> {
    if (this.#structuralFailure === undefined) {
      const snapshot = this.#state.snapshot;
      const reproduction: RuntimeStructuralReproduction = Object.freeze({
        schemaVersion: 1,
        detectedAtRevision: snapshot.revision.toString(),
        defectKind: defect.kind,
        commandType: safeCommandType(envelope.command),
        commandOrigin: envelope.origin,
        causeName:
          defect.kind === "invariant-rejection"
            ? "InvariantViolation"
            : safeCauseName(defect.cause),
        workspaceCounts: Object.freeze({
          panels: snapshot.panels.ids.length,
          groups: snapshot.groups.ids.length,
          nodes: snapshot.nodes.ids.length,
          surfaces: snapshot.surfaces.ids.length,
          recoverableClosedPanels: snapshot.recoverableClosedPanels.length,
        }),
        recentTransactions: Object.freeze(
          this.#transactions
            .slice(-this.#structuralReproductionTransactionLimit)
            .map(redactedTransactionSummary),
        ),
      });
      this.#structuralFailure = Object.freeze({
        code: "STRUCTURAL_MUTATION_FROZEN",
        revision: snapshot.revision,
        reproduction,
      });
      this.#queue.length = 0;
      try {
        this.#onStructuralFailure?.(this.#structuralFailure);
      } catch {
        // Failure reporting is observational and cannot weaken fail-closed state.
      }
    }
    return this.#structuralFrozenReceipt(envelope);
  }

  #structuralFrozenReceipt(
    envelope: CommandEnvelope,
  ): Extract<RuntimeDispatchReceipt, { readonly status: "rejected" }> {
    const result: Extract<KernelStateResult, { readonly ok: false }> = {
      ok: false,
      state: this.#state,
      error: this.#structuralFrozenError(envelope),
    };
    return {
      status: "rejected",
      commandId: envelope.id,
      result,
      runtimeCode: "STRUCTURAL_MUTATION_FROZEN",
    };
  }

  #structuralFrozenError(envelope: CommandEnvelope) {
    return {
      code: "INVARIANT_VIOLATION" as const,
      message: "Structural mutation is frozen at the last valid workspace revision.",
      remediation: Object.freeze([
        "Export the redacted structural reproduction",
        "Restore or recreate the runtime from a known-valid snapshot",
      ]),
      commandId: envelope.id,
      revision: this.#state.snapshot.revision,
      details: { runtimeCode: "STRUCTURAL_MUTATION_FROZEN" },
    };
  }

  #enqueue(envelope: CommandEnvelope): RuntimeDispatchReceipt {
    if (this.#queue.length >= this.#queueLimit) {
      return this.#queueRejection(envelope, "QUEUE_CAPACITY_EXCEEDED", this.#queueLimit);
    }

    const remaining = this.#queueDrainRemaining ?? 0;
    if (this.#queue.length >= remaining) {
      return this.#queueRejection(envelope, "QUEUE_DRAIN_BUDGET_EXCEEDED", this.#queueDrainLimit);
    }

    this.#queue.push({ envelope });
    return { status: "queued", commandId: envelope.id };
  }

  #queueRejection(
    envelope: CommandEnvelope,
    reason: RuntimeQueueRejectionCode,
    limit: number,
  ): Extract<RuntimeDispatchReceipt, { readonly status: "rejected" }> {
    const capacity = reason === "QUEUE_CAPACITY_EXCEEDED";
    const result: Extract<KernelStateResult, { readonly ok: false }> = {
      ok: false,
      state: this.#state,
      error: {
        code: "INVALID_COMMAND",
        message: capacity
          ? `Reentrant command queue capacity ${String(limit)} was exceeded.`
          : `Reentrant drain budget ${String(limit)} was exceeded.`,
        remediation: capacity
          ? ["Reduce commands dispatched by one notification", "Increase queueLimit deliberately"]
          : [
              "Stop dispatching an endless command chain from subscribers",
              "Increase queueDrainLimit deliberately",
            ],
        commandId: envelope.id,
        revision: this.#state.snapshot.revision,
        details: { runtimeCode: reason, limit },
      },
    };
    return { status: "rejected", commandId: envelope.id, result, runtimeCode: reason };
  }

  /**
   * A semantic commit is final before observers run. Notification therefore
   * follows a fail-safe policy: snapshot both listener sets, call every
   * listener in insertion order, isolate each exception, report failures, then
   * drain commands queued by any listener. Subscriber code can never turn an
   * accepted transaction into an apparent dispatch failure.
   */
  #notifySubscribers(transaction: CommittedTransaction): void {
    const snapshotListeners = [...this.#listeners];
    const transactionListeners = [...this.#transactionListeners];
    const failures: SubscriberNotificationFailure[] = [];

    this.#notifying = true;
    try {
      for (const [listenerIndex, listener] of snapshotListeners.entries()) {
        if (this.#disposed) break;
        try {
          listener();
        } catch (cause) {
          failures.push({
            channel: "snapshot",
            listenerIndex,
            transactionId: transaction.id,
            revision: transaction.revision,
            cause,
          });
        }
      }
      for (const [listenerIndex, listener] of transactionListeners.entries()) {
        if (this.#disposed) break;
        try {
          listener(transaction);
        } catch (cause) {
          failures.push({
            channel: "transaction",
            listenerIndex,
            transactionId: transaction.id,
            revision: transaction.revision,
            cause,
          });
        }
      }

      for (const failure of failures) {
        if (this.#disposed) break;
        this.#recordSubscriberFailure(failure);
      }
    } finally {
      this.#notifying = false;
    }
  }

  #recordSubscriberFailure(failure: SubscriberNotificationFailure): void {
    if (this.#notificationErrorLimit > 0) {
      this.#subscriberErrors.push(
        Object.freeze({
          ...failure,
          cause: this.#retainSubscriberErrorCause
            ? failure.cause
            : summarizeSubscriberCause(failure.cause),
        }),
      );
      if (this.#subscriberErrors.length > this.#notificationErrorLimit) {
        this.#subscriberErrors.splice(
          0,
          this.#subscriberErrors.length - this.#notificationErrorLimit,
        );
      }
    }

    try {
      this.#onSubscriberError?.(failure);
    } catch {
      // Error reporting is observational. A faulty reporting hook cannot
      // affect commit success, later observers, or queued-command progress.
    }
  }

  #drainQueue(): void {
    if (this.#draining || this.#notifying || this.#disposed) return;

    this.#draining = true;
    try {
      while (this.#queue.length > 0 && !this.#disposed) {
        const remaining = this.#queueDrainRemaining ?? 0;
        if (remaining === 0) {
          // Enqueue admission reserves drain budget, so this branch is only a
          // defensive safeguard against future internal changes.
          this.#queue.length = 0;
          break;
        }
        const next = this.#queue.shift();
        if (next !== undefined) {
          this.#queueDrainRemaining = remaining - 1;
          this.#apply(next.envelope);
        }
      }
    } finally {
      this.#draining = false;
      this.#queueDrainRemaining = undefined;
    }
  }

  #assertLive(): void {
    if (this.#disposed) {
      throw new Error("Workspace runtime has been disposed.");
    }
  }
}

function summarizeSubscriberCause(cause: unknown): Readonly<{ name: string }> {
  return Object.freeze({
    name: cause instanceof Error && cause.name.length > 0 ? cause.name : "UnknownSubscriberError",
  });
}

function safeCommandType(command: WorkspaceCommand): WorkspaceCommandType | "unknown" {
  try {
    const type = (command as { readonly type?: unknown }).type;
    return isWorkspaceCommandType(type) ? type : "unknown";
  } catch {
    return "unknown";
  }
}

function safeCauseName(cause: unknown): string {
  try {
    if (!(cause instanceof Error)) return "UnknownStructuralError";
    const knownNames = new Set([
      "AggregateError",
      "DataCloneError",
      "Error",
      "EvalError",
      "RangeError",
      "ReferenceError",
      "SyntaxError",
      "TypeError",
      "URIError",
    ]);
    return knownNames.has(cause.name) ? cause.name : "StructuralError";
  } catch {
    return "UnknownStructuralError";
  }
}

function redactedTransactionSummary(transaction: CommittedTransaction): RedactedTransactionSummary {
  return Object.freeze({
    origin: transaction.origin,
    commandType: transaction.command.type,
    previousRevision: transaction.previousRevision.toString(),
    revision: transaction.revision.toString(),
    patchKinds: Object.freeze([...new Set(transaction.patches.map((patch) => patch.kind))].sort()),
  });
}

function validatedLimit(value: number | undefined, fallback: number, name: string): number {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer`);
  }
  return resolved;
}

function defaultCreateCommandId(): CommandId {
  return commandId(`cmd_${globalThis.crypto.randomUUID()}`);
}

function labelForCommand(command: WorkspaceCommand): string {
  return command.type
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}
