import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it } from "node:test";
import { buildFiles } from "../scripts/build.ts";

const ROOT = join(import.meta.dirname, "..");
const DIST = join(ROOT, "dist");

function committedFiles(dir: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      const path = join(entry.parentPath, entry.name);
      files.set(relative(dir, path), readFileSync(path, "utf8"));
    }
  }
  return files;
}

// Proves: the shipped dist is the build of the current sources, so the hook runs what src says.
describe("dist", () => {
  it("holds exactly the build of src, file for file", () => {
    const built = buildFiles(join(ROOT, "src"));
    const committed = committedFiles(DIST);
    assert.deepEqual([...committed.keys()].sort(), [...built.keys()].sort());
    for (const [path, text] of built) {
      assert.equal(committed.get(path), text, `dist/${path} is stale: run npm run build`);
    }
  });

  it("holds the entry file that hooks.json runs", () => {
    const hooks = readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8");
    const entry = /\$\{CLAUDE_PLUGIN_ROOT\}\/dist\/([^"\\]+)/.exec(hooks)?.[1];
    assert.equal(entry, "hook.js");
    assert.ok(buildFiles(join(ROOT, "src")).has(entry), "the build has no dist/hook.js");
  });

  it("imports only .js files, never a .ts source", () => {
    for (const [path, text] of buildFiles(join(ROOT, "src"))) {
      assert.doesNotMatch(text, /from\s+"[^"]*\.ts"/, `dist/${path} imports a .ts file`);
    }
  });
});
