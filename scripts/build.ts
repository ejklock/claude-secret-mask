import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, relative, resolve } from "node:path";

// A relative import of a .ts source; the build points it at the .js file it emits beside it.
const TS_IMPORT = /(\bfrom\s+(["'])\.{1,2}\/[^"']*)\.ts\2/g;

/**
 * Builds every .ts file under a source directory into JavaScript: Node's own type stripping,
 * then relative .ts imports rewritten to .js. Plain JavaScript skips the type-stripping loader
 * that Node starts for a .ts entry, which is most of the hook's start-up time.
 *
 * @param srcDir - The directory holding the TypeScript sources.
 * @returns The JavaScript text of each file, keyed by its path relative to the output root.
 */
export function buildFiles(srcDir: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const entry of readdirSync(srcDir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".ts")) {
      const path = join(entry.parentPath, entry.name);
      const source = readFileSync(path, "utf8");
      const output = stripTypeScriptTypes(source).replace(TS_IMPORT, "$1.js$2");
      files.set(relative(srcDir, path).replace(/\.ts$/, ".js"), output);
    }
  }
  return files;
}

/**
 * Replaces the output directory with the build of the source directory.
 *
 * @param srcDir - The directory holding the TypeScript sources.
 * @param outDir - The directory to write; its previous content is removed.
 */
export function writeBuild(srcDir: string, outDir: string): void {
  const files = buildFiles(srcDir);
  rmSync(outDir, { recursive: true, force: true });
  for (const [path, text] of files) {
    const target = join(outDir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename) {
  const root = join(import.meta.dirname, "..");
  writeBuild(join(root, "src"), join(root, "dist"));
}
