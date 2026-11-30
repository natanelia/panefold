import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import ts from "typescript";

import { createWorkspaceLayout } from "../packages/model/dist/index.js";
import { projectModelWorkspace } from "../packages/react/dist/model.js";
import { pairedBenchmark, reportBenchmarks } from "./benchmarks/paired.mjs";

const baselineRef = "5c4068a5b4764e23bed563022a6d6fb4533cd329";
const source = execFileSync(
  "git",
  ["show", `${baselineRef}:packages/react/src/model-adapter.ts`],
  { cwd: new URL("../", import.meta.url), encoding: "utf8" },
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext },
});
const baselineCode = outputText.replace(
  /from "@panefold\/(geometry|kernel|model)"/g,
  (_, name) => `from "${new URL(`../packages/${name}/dist/index.js`, import.meta.url).href}"`,
);
const { projectModelWorkspace: baseline } = await import(
  `data:text/javascript;base64,${Buffer.from(baselineCode).toString("base64")}`
);

// Use complete workspace projections, including panels, groups and split nodes.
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
    groups.push({ id: `group:${g}`, panels: ids });
  }
  const rows = [];
  for (let start = 0; start < groups.length; start += 8) {
    const children = groups.slice(start, start + 8);
    rows.push(children.length === 1 ? children[0] : { axis: "inline", children });
  }
  return createWorkspaceLayout({
    panels,
    layout: rows.length === 1 ? rows[0] : { axis: "block", children: rows },
  });
}

const results = [];
for (const [groupCount, tabs] of [
  [1, 4],
  [8, 4],
  [32, 4],
  [128, 4],
  [500, 4],
]) {
  const snapshot = fixture(groupCount, tabs);
  const original = baseline(snapshot);
  const candidate = projectModelWorkspace(snapshot);
  assert.deepEqual(candidate, original);
  assert.deepEqual(Object.keys(candidate.nodes), Object.keys(original.nodes));
  const options = { groupLabel: (group) => String(group.id) };
  assert.deepEqual(projectModelWorkspace(snapshot, options), baseline(snapshot, options));
  results.push(
    pairedBenchmark(
      `projection/${groupCount}-groups/${tabs}-tabs`,
      () => baseline(snapshot),
      () => projectModelWorkspace(snapshot),
    ),
  );
}

reportBenchmarks(results, {
  baseline: baselineRef,
  comparison:
    "Pinned original model adapter TypeScript transpiled to ESM versus built candidate. Both share the same built model, kernel and geometry dependencies. Complete projection CPU cost only, not end-to-end interaction latency.",
});
