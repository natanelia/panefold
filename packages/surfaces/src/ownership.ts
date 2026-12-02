import type { PanelId, SurfaceId } from "@panefold/model";

import type { OwnershipToken, PanelOwnership, SurfaceOwnershipRegistryPort } from "./types";

export class SurfaceOwnershipRegistry implements SurfaceOwnershipRegistryPort {
  readonly #owners = new Map<PanelId, PanelOwnership>();
  readonly #activeTransfers = new Map<PanelId, OwnershipToken>();

  public register(panelId: PanelId, surfaceId: SurfaceId, coordinatorEpoch: number): void {
    validateEpoch(coordinatorEpoch);
    const existing = this.#owners.get(panelId);
    if (existing !== undefined) {
      if (existing.surfaceId !== surfaceId || existing.state !== "owned") {
        throw new Error(`Panel ${panelId} already has an authoritative owner`);
      }
      if (coordinatorEpoch < existing.coordinatorEpoch) {
        throw new Error(`Panel ${panelId} rejected a stale coordinator epoch`);
      }
    }
    this.#activeTransfers.delete(panelId);
    this.#owners.set(panelId, frozenOwnership(panelId, surfaceId, coordinatorEpoch, "owned"));
  }

  public begin(token: OwnershipToken): boolean {
    const transfer = snapshotOwnershipToken(token);
    const owner = this.#owners.get(transfer.panelId);
    if (
      owner === undefined ||
      owner.surfaceId !== transfer.sourceSurfaceId ||
      owner.coordinatorEpoch !== transfer.coordinatorEpoch ||
      owner.state !== "owned" ||
      this.#activeTransfers.has(transfer.panelId)
    ) {
      return false;
    }
    this.#activeTransfers.set(transfer.panelId, transfer);
    this.#owners.set(
      transfer.panelId,
      frozenOwnership(
        transfer.panelId,
        transfer.sourceSurfaceId,
        transfer.coordinatorEpoch,
        "transferring",
        transfer.token,
        transfer.sourceSurfaceId,
      ),
    );
    return true;
  }

  public commit(token: OwnershipToken): boolean {
    const transfer = snapshotOwnershipToken(token);
    const owner = this.#owners.get(transfer.panelId);
    if (
      owner?.state !== "transferring" ||
      owner.transferToken !== transfer.token ||
      owner.coordinatorEpoch !== transfer.coordinatorEpoch ||
      owner.surfaceId !== transfer.sourceSurfaceId ||
      !matchesOwnershipToken(this.#activeTransfers.get(transfer.panelId), transfer)
    ) {
      return false;
    }
    this.#owners.set(
      transfer.panelId,
      frozenOwnership(
        transfer.panelId,
        transfer.destinationSurfaceId,
        transfer.coordinatorEpoch,
        "destination-pending-ready",
        transfer.token,
        transfer.sourceSurfaceId,
      ),
    );
    return true;
  }

  public ready(token: OwnershipToken): boolean {
    const transfer = snapshotOwnershipToken(token);
    const owner = this.#owners.get(transfer.panelId);
    if (
      owner?.state !== "destination-pending-ready" ||
      owner.transferToken !== transfer.token ||
      owner.coordinatorEpoch !== transfer.coordinatorEpoch ||
      owner.surfaceId !== transfer.destinationSurfaceId ||
      !matchesOwnershipToken(this.#activeTransfers.get(transfer.panelId), transfer)
    ) {
      return false;
    }
    this.#activeTransfers.delete(transfer.panelId);
    this.#owners.set(
      transfer.panelId,
      frozenOwnership(
        transfer.panelId,
        transfer.destinationSurfaceId,
        transfer.coordinatorEpoch,
        "owned",
      ),
    );
    return true;
  }

  public rollback(token: OwnershipToken): SurfaceId | undefined {
    const transfer = snapshotOwnershipToken(token);
    const owner = this.#owners.get(transfer.panelId);
    const expectedSurfaceId =
      owner?.state === "transferring" ? transfer.sourceSurfaceId : transfer.destinationSurfaceId;
    if (
      owner === undefined ||
      owner.state === "owned" ||
      owner.transferToken !== transfer.token ||
      owner.coordinatorEpoch !== transfer.coordinatorEpoch ||
      owner.surfaceId !== expectedSurfaceId ||
      !matchesOwnershipToken(this.#activeTransfers.get(transfer.panelId), transfer)
    ) {
      return undefined;
    }
    this.#activeTransfers.delete(transfer.panelId);
    const safeSurfaceId = owner.previousSurfaceId ?? transfer.sourceSurfaceId;
    this.#owners.set(
      transfer.panelId,
      frozenOwnership(transfer.panelId, safeSurfaceId, transfer.coordinatorEpoch, "owned"),
    );
    return safeSurfaceId;
  }

  public recoverSurface(
    lostSurfaceId: SurfaceId,
    recoverySurfaceId: SurfaceId,
    coordinatorEpoch: number,
  ): readonly PanelId[] {
    validateEpoch(coordinatorEpoch);
    for (const owner of this.#owners.values()) {
      if (owner.surfaceId === lostSurfaceId && coordinatorEpoch <= owner.coordinatorEpoch) {
        throw new Error(`Surface ${lostSurfaceId} rejected a stale coordinator epoch`);
      }
    }

    const recovered: PanelId[] = [];
    for (const [panelId, owner] of this.#owners) {
      if (owner.surfaceId !== lostSurfaceId) continue;
      this.#activeTransfers.delete(panelId);
      this.#owners.set(
        panelId,
        frozenOwnership(panelId, recoverySurfaceId, coordinatorEpoch, "owned"),
      );
      recovered.push(panelId);
    }
    return Object.freeze(recovered.sort(compareStrings));
  }

  public ownerOf(panelId: PanelId): PanelOwnership | undefined {
    return this.#owners.get(panelId);
  }

  public snapshot(): readonly PanelOwnership[] {
    return Object.freeze(
      [...this.#owners.values()].sort((left, right) => compareStrings(left.panelId, right.panelId)),
    );
  }
}

function frozenOwnership(
  panelId: PanelId,
  surfaceId: SurfaceId,
  coordinatorEpoch: number,
  state: PanelOwnership["state"],
  transferToken?: string,
  previousSurfaceId?: SurfaceId,
): PanelOwnership {
  return Object.freeze({
    panelId,
    surfaceId,
    coordinatorEpoch,
    state,
    ...(transferToken === undefined ? {} : { transferToken }),
    ...(previousSurfaceId === undefined ? {} : { previousSurfaceId }),
  });
}

function validateEpoch(epoch: number): void {
  if (!Number.isSafeInteger(epoch) || epoch < 0) {
    throw new RangeError("Coordinator epoch must be a non-negative safe integer");
  }
}

function snapshotOwnershipToken(token: OwnershipToken): OwnershipToken {
  return Object.freeze({
    token: token.token,
    panelId: token.panelId,
    sourceSurfaceId: token.sourceSurfaceId,
    destinationSurfaceId: token.destinationSurfaceId,
    coordinatorEpoch: token.coordinatorEpoch,
    sessionNonce: token.sessionNonce,
    baseRevision: token.baseRevision,
  });
}

function matchesOwnershipToken(
  expected: OwnershipToken | undefined,
  actual: OwnershipToken,
): boolean {
  return (
    expected !== undefined &&
    expected.token === actual.token &&
    expected.panelId === actual.panelId &&
    expected.sourceSurfaceId === actual.sourceSurfaceId &&
    expected.destinationSurfaceId === actual.destinationSurfaceId &&
    expected.coordinatorEpoch === actual.coordinatorEpoch &&
    expected.sessionNonce === actual.sessionNonce &&
    expected.baseRevision === actual.baseRevision
  );
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
