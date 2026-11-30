import { execFileSync } from "node:child_process";
import { extname, resolve } from "node:path";
import process from "node:process";

const root = resolve(import.meta.dirname, "..");
const paths = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  { cwd: root, encoding: "utf8" },
).split("\0");
const javascriptExtensions = new Set([".js", ".jsx", ".cjs", ".mjs"]);
const violations = [...new Set(paths.filter((path) => javascriptExtensions.has(extname(path))))];
if (violations.length > 0) {
  throw new Error(
    `Repository source must be TypeScript; found:\n${violations.sort().join("\n")}`,
  );
}
process.stdout.write("TypeScript-only source boundary verified.\n");
