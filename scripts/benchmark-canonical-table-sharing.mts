import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

import { solveLayout, type LogicalRect } from "../packages/geometry/dist/index.js";
import { commandId, createWorkspaceLayout, nodeId } from "../packages/model/dist/index.js";
import type {
  CommandEnvelope,
  KernelResult,
  PanelInput,
  WorkspaceCommand,
  WorkspaceGroupLayout,
  WorkspaceLayoutNode,
  WorkspaceSnapshot,
} from "../packages/model/dist/index.js";
import type {
  WorkspaceCommandAdapter,
  WorkspacePanelDropPlanContext,
  WorkspacePanelDropRequest,
  WorkspaceProjection,
} from "../packages/react/src/types.ts";
import { pairedBenchmark, reportBenchmarks, type BenchmarkResult } from "./benchmarks/paired.mts";

const baselineRef = "02bddb607337e0386cd97597214606780ea0672e";
const candidateRef = "dda27210d90b2b20da1474a7609bd32ed65c26b2";
const candidateKernelFiles = new Set(["canonicalize.ts", "internal.ts"]);
const root = fileURLToPath(new URL("../", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "panefold-canonical-tables-"));
const kernelDir = "packages/kernel/src";
const adapterPath = "packages/react/src/model-adapter.ts";
const deferredTabDropPath = "packages/react/src/deferred-tab-drop.ts";

type KernelImplementation = {
  readonly executeCommand: (
    snapshot: WorkspaceSnapshot,
    envelope: CommandEnvelope,
  ) => KernelResult;
};
type AdapterImplementation = {
  readonly projectModelWorkspace: (snapshot: WorkspaceSnapshot) => WorkspaceProjection;
  readonly createModelWorkspaceCommands: (
    getSnapshot: () => WorkspaceSnapshot,
  ) => WorkspaceCommandAdapter<WorkspaceCommand>;
};
type Implementation = {
  readonly kernel: KernelImplementation;
  readonly adapter: AdapterImplementation;
};

type SharedPackage = "model" | "geometry";

const sharedPackage = (name: SharedPackage): string =>
  new URL("../packages/" + name + "/dist/index.js", import.meta.url).href;

function loadSource(path: string, ref: string): string {
  return execFileSync("git", ["show", ref + ":" + path], {
    cwd: root,
    encoding: "utf8",
  });
}

function transpile(source: string): string {
  return ts
    .transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2023,
        module: ts.ModuleKind.ESNext,
      },
    })
    .outputText.replace(
      /from "@panefold\/(model|geometry)"/g,
      (_match: string, packageName: string) =>
        'from "' + sharedPackage(packageName as SharedPackage) + '"',
    )
    .replace(/from "@panefold\/kernel"/g, 'from "./index.mjs"')
    .replace(
      /from "\.\/([\w-]+)"/g,
      (_match: string, moduleName: string) => 'from "./' + moduleName + '.mjs"',
    );
}

// Both variants use the current-main React adapter, model, and geometry.
// Only the two files changed by the candidate commit differ. The candidate
// branch itself is older than main, so loading its whole kernel or adapter
// would accidentally benchmark unrelated historical changes.
async function loadImplementation(
  name: string,
  useCandidateKernel: boolean,
): Promise<Implementation> {
  const directory = join(scratch, name);
  mkdirSync(directory);

  for (const file of readdirSync(join(root, kernelDir)).filter((entry) => entry.endsWith(".ts"))) {
    const ref = useCandidateKernel && candidateKernelFiles.has(file) ? candidateRef : baselineRef;
    writeFileSync(
      join(directory, file.replace(/\.ts$/, ".mjs")),
      transpile(loadSource(kernelDir + "/" + file, ref)),
    );
  }

  writeFileSync(
    join(directory, "deferred-tab-drop.mjs"),
    transpile(loadSource(deferredTabDropPath, baselineRef)),
  );
  writeFileSync(join(directory, "adapter.mjs"), transpile(loadSource(adapterPath, baselineRef)));

  const kernel = (await import(
    pathToFileURL(join(directory, "index.mjs")).href
  )) as KernelImplementation;
  const adapter = (await import(
    pathToFileURL(join(directory, "adapter.mjs")).href
  )) as AdapterImplementation;
  return { kernel, adapter };
}

function fixture(groupCount: number, tabs: number): WorkspaceSnapshot {
  const panels: PanelInput[] = [];
  const groups: WorkspaceGroupLayout[] = [];

  for (let groupIndex = 0; groupIndex < groupCount; groupIndex += 1) {
    const panelIds: string[] = [];
    for (let panelIndex = 0; panelIndex < tabs; panelIndex += 1) {
      const id = "panel:" + groupIndex + ":" + panelIndex;
      panelIds.push(id);
      panels.push({
        id,
        type: "benchmark.panel",
        title: id,
        parameters: { groupIndex, panelIndex },
      });
    }
    groups.push({
      id: "group:" + groupIndex,
      nodeId: "node:" + groupIndex,
      panels: panelIds,
    });
  }

  const rows: WorkspaceLayoutNode[] = [];
  for (let start = 0; start < groups.length; start += 4) {
    const children = groups.slice(start, start + 4);
    const child = children[0];
    assert.ok(child);
    rows.push(children.length === 1 ? child : { axis: "inline", children });
  }

  const firstRow = rows[0];
  assert.ok(firstRow);
  const layout: WorkspaceLayoutNode =
    rows.length === 1 ? firstRow : { axis: "block", children: rows };
  return createWorkspaceLayout({ panels, layout });
}

function previewWorkload(
  implementation: Implementation,
  snapshot: WorkspaceSnapshot,
): () => unknown[] {
  const projection = implementation.adapter.projectModelWorkspace(snapshot);
  const commands = implementation.adapter.createModelWorkspaceCommands(() => snapshot);
  const planPanelDrop = commands.planPanelDrop;
  const planPanelTabDrop = commands.planPanelTabDrop;
  if (planPanelDrop === undefined || planPanelTabDrop === undefined) {
    throw new Error("The model adapter must expose its built-in panel drop planners");
  }

  const bounds: LogicalRect = {
    inlineStart: 0,
    blockStart: 0,
    inlineSize: 1440,
    blockSize: 900,
  };
  const layout = solveLayout(snapshot, nodeId(projection.rootNodeId), bounds, {
    splitterSize: 4,
  });
  const sourceGroup = projection.groups["group:0"];
  if (sourceGroup === undefined) throw new Error("Missing source group");

  const sourcePanels = sourceGroup.panelIds.map((id) => {
    const panel = projection.panels[id];
    if (panel === undefined) throw new Error("Missing source panel " + id);
    return panel;
  });
  const panel = sourcePanels[0];
  if (panel === undefined) throw new Error("Missing source panel");

  const requests: Array<() => unknown> = [];
  for (const targetGroup of Object.values(projection.groups)) {
    const targetPanels = targetGroup.panelIds.map((id) => {
      const targetPanel = projection.panels[id];
      if (targetPanel === undefined) throw new Error("Missing target panel " + id);
      return targetPanel;
    });
    const targetNode = Object.values(projection.nodes).find(
      (node) => node.kind === "group" && node.groupId === targetGroup.id,
    );
    const targetRect = layout.groupRects[targetGroup.id];
    if (targetNode === undefined || targetRect === undefined) {
      throw new Error("Missing geometry for target group " + targetGroup.id);
    }

    const requestBase = {
      revision: projection.revision,
      panel,
      sourceGroup,
      sourcePanels,
      targetGroup,
      targetPanels,
      targetNodeId: targetNode.id,
    };
    const context: WorkspacePanelDropPlanContext = {
      bounds,
      targetRect,
      splitterSize: 4,
    };
    const centerRequest: WorkspacePanelDropRequest = {
      ...requestBase,
      target: { kind: "center", ratio: 1 },
    };
    requests.push(() => planPanelDrop(centerRequest, context));

    for (const edge of ["inline-start", "inline-end", "block-start", "block-end"] as const) {
      const edgeRequest: WorkspacePanelDropRequest = {
        ...requestBase,
        target: { kind: "edge", edge, ratio: 0.5 },
      };
      requests.push(() => planPanelDrop(edgeRequest, context));
    }

    if (targetGroup.id !== sourceGroup.id) {
      const beforePanelId = targetGroup.panelIds[0];
      if (beforePanelId === undefined) {
        throw new Error("Target group " + targetGroup.id + " has no insertion anchor");
      }
      const insertionRequest: WorkspacePanelDropRequest = {
        ...requestBase,
        target: { kind: "center", ratio: 1, beforePanelId },
      };
      requests.push(() => planPanelTabDrop(insertionRequest, context));
    }
  }

  return () => requests.map((plan) => plan());
}

try {
  const baseline = await loadImplementation("baseline", false);
  const candidate = await loadImplementation("candidate", true);
  const results: BenchmarkResult[] = [];

  for (const groupCount of [2, 8, 24]) {
    const snapshot = fixture(groupCount, 4);
    const before = previewWorkload(baseline, snapshot);
    const after = previewWorkload(candidate, snapshot);
    const expected = before();
    assert(expected.every((plan) => plan !== undefined));
    assert.deepEqual(after(), expected);
    results.push(
      pairedBenchmark("all-panel-drop-previews/" + groupCount + "-groups/4-tabs", before, after),
    );

    const panelId = snapshot.panels.ids[1];
    assert.ok(panelId);
    const envelope: CommandEnvelope = {
      id: commandId("bench:select"),
      label: "Select tab",
      origin: "application",
      baseRevision: snapshot.revision,
      command: { type: "select-panel", panelId, activate: true },
    };
    const selectBefore = () => baseline.kernel.executeCommand(snapshot, envelope);
    const selectAfter = () => candidate.kernel.executeCommand(snapshot, envelope);
    const selection = selectBefore();
    assert(selection.ok);
    assert.deepEqual(selectAfter(), selection);
    results.push(
      pairedBenchmark("select-panel/" + groupCount + "-groups/4-tabs", selectBefore, selectAfter),
    );
  }

  reportBenchmarks(results, {
    baseline: baselineRef,
    candidate: candidateRef,
    candidateFiles: [...candidateKernelFiles],
    adapter: baselineRef,
    comparison:
      "Identically transpiled kernel and current-main React adapter, with shared built model and geometry. All center/edge/foreign insertion previews plus select transaction. CPU cost only; not browser latency or heap-allocation evidence.",
  });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
