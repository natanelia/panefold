import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

import { solveLayout } from "../packages/geometry/dist/index.js";
import { createWorkspaceLayout } from "../packages/model/dist/index.js";
import { pairedBenchmark, reportBenchmarks } from "./benchmarks/paired.mts";

const baselineRef = "02bddb607337e0386cd97597214606780ea0672e";
const candidateRef = "dda27210d90b2b20da1474a7609bd32ed65c26b2";
const root = fileURLToPath(new URL("../", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "panefold-canonical-tables-"));
const kernelDir = "packages/kernel/src";
const adapterPath = "packages/react/src/model-adapter.ts";
const sharedPackage = (name) =>
  new URL(`../packages/${name}/dist/index.js`, import.meta.url).href;

function loadSource(path, ref) {
  return ref === undefined
    ? readFileSync(join(root, path), "utf8")
    : execFileSync("git", ["show", `${ref}:${path}`], { cwd: root, encoding: "utf8" });
}

// Transpile both revisions identically, using the same model/geometry modules.
// Only the kernel source differs; the real React model adapter is unchanged.
async function loadImplementation(name, ref) {
  const directory = join(scratch, name);
  mkdirSync(directory);
  const transpile = (source) =>
    ts
      .transpileModule(source, {
        compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext },
      })
      .outputText.replace(/from "@panefold\/(model|geometry)"/g, (_, pkg) =>
        `from "${sharedPackage(pkg)}"`,
      )
      .replace(/from "@panefold\/kernel"/g, 'from "./index.mjs"')
      .replace(/from "\.\/([\w-]+)"/g, 'from "./$1.mjs"');
  for (const file of readdirSync(join(root, kernelDir)).filter((path) => path.endsWith(".ts"))) {
    writeFileSync(
      join(directory, file.replace(/\.ts$/, ".mjs")),
      transpile(loadSource(`${kernelDir}/${file}`, ref)),
    );
  }
  writeFileSync(join(directory, "adapter.mjs"), transpile(loadSource(adapterPath, ref)));
  return {
    kernel: await import(pathToFileURL(join(directory, "index.mjs")).href),
    adapter: await import(pathToFileURL(join(directory, "adapter.mjs")).href),
  };
}

function fixture(groupCount, tabs) {
  const panels = [];
  const groups = [];
  for (let g = 0; g < groupCount; g += 1) {
    const ids = [];
    for (let p = 0; p < tabs; p += 1) {
      const id = `panel:${g}:${p}`;
      ids.push(id);
      panels.push({ id, type: "benchmark.panel", title: id, parameters: { g, p } });
    }
    groups.push({ id: `group:${g}`, nodeId: `node:${g}`, panels: ids });
  }
  const rows = [];
  for (let start = 0; start < groups.length; start += 4) {
    const children = groups.slice(start, start + 4);
    rows.push(children.length === 1 ? children[0] : { axis: "inline", children });
  }
  return createWorkspaceLayout({
    panels,
    layout: rows.length === 1 ? rows[0] : { axis: "block", children: rows },
  });
}

function previewWorkload(implementation, snapshot) {
  const { adapter } = implementation;
  const projection = adapter.projectModelWorkspace(snapshot);
  const commands = adapter.createModelWorkspaceCommands(() => snapshot);
  const bounds = { inlineStart: 0, blockStart: 0, inlineSize: 1440, blockSize: 900 };
  const layout = solveLayout(snapshot, projection.rootNodeId, bounds, { splitterSize: 4 });
  const sourceGroup = projection.groups["group:0"];
  const sourcePanels = sourceGroup.panelIds.map((id) => projection.panels[id]);
  const panel = sourcePanels[0];
  const requests = [];
  for (const targetGroup of Object.values(projection.groups)) {
    const targetPanels = targetGroup.panelIds.map((id) => projection.panels[id]);
    const request = {
      revision: projection.revision,
      panel,
      sourceGroup,
      sourcePanels,
      targetGroup,
      targetPanels,
      targetNodeId: Object.values(projection.nodes).find((node) => node.groupId === targetGroup.id)
        .id,
    };
    const context = { bounds, targetRect: layout.groupRects[targetGroup.id], splitterSize: 4 };
    requests.push(() =>
      commands.planPanelDrop({ ...request, target: { kind: "center", ratio: 1 } }, context),
    );
    for (const edge of ["inline-start", "inline-end", "block-start", "block-end"]) {
      requests.push(() =>
        commands.planPanelDrop({ ...request, target: { kind: "edge", edge, ratio: 0.5 } }, context),
      );
    }
    if (targetGroup.id !== sourceGroup.id) {
      requests.push(() =>
        commands.planPanelTabDrop(
          { ...request, target: { kind: "center", ratio: 1, beforePanelId: targetGroup.panelIds[0] } },
          context,
        ),
      );
    }
  }
  return () => requests.map((plan) => plan());
}

try {
  const baseline = await loadImplementation("baseline", baselineRef);
  const candidate = await loadImplementation("candidate", candidateRef);
  const results = [];
  for (const groupCount of [2, 8, 24]) {
    const snapshot = fixture(groupCount, 4);
    const before = previewWorkload(baseline, snapshot);
    const after = previewWorkload(candidate, snapshot);
    const expected = before();
    assert(expected.every((plan) => plan !== undefined));
    assert.deepEqual(after(), expected);
    results.push(
      pairedBenchmark(`all-panel-drop-previews/${groupCount}-groups/4-tabs`, before, after),
    );
    const envelope = {
      id: "bench:select",
      label: "Select tab",
      origin: "application",
      baseRevision: snapshot.revision,
      command: { type: "select-panel", panelId: "panel:0:1", activate: true },
    };
    const selectBefore = () => baseline.kernel.executeCommand(snapshot, envelope);
    const selectAfter = () => candidate.kernel.executeCommand(snapshot, envelope);
    const selection = selectBefore();
    assert(selection.ok);
    assert.deepEqual(selectAfter(), selection);
    results.push(
      pairedBenchmark(`select-panel/${groupCount}-groups/4-tabs`, selectBefore, selectAfter),
    );
  }
  reportBenchmarks(results, {
    baseline: baselineRef,
    candidate: candidateRef,
    comparison:
      "Identically transpiled kernel and real model adapter, shared built model and geometry. All center/edge/foreign insertion previews plus select transaction. CPU cost only; not browser latency.",
  });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
