import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";

const ROOT = join(import.meta.dirname, "..");
const SHIM = join(ROOT, "bin", "secret-mask-shim");
const BINARY = process.env["SECRET_MASK_BIN"] ?? join(ROOT, "target", "release", "secret-mask");
const VERSION = /^SECRET_MASK_VERSION="([^"]+)"$/m.exec(readFileSync(SHIM, "utf8"))?.[1] ?? "";
const EVENT = JSON.stringify({
  tool_name: "Bash",
  tool_input: { command: "cat .env" },
  tool_response: { stdout: "DB_PASSWORD=fake-shim-pass-1", stderr: "" },
});

const dirs: string[] = [];
after(() => {
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "secret-mask-shim-"));
  dirs.push(dir);
  return dir;
}

function script(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(path, 0o755);
}

function run(args: readonly string[], env: NodeJS.ProcessEnv, command = "bash") {
  const result = spawnSync(command, args, { input: EVENT, encoding: "utf8", env });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

const nodeOutput = (): string =>
  spawnSync(process.execPath, [join(ROOT, "dist", "hook.js")], { input: EVENT, encoding: "utf8", env: {} }).stdout;

// Proves: the hook command in hooks.json runs the installed binary, falls back to the Node
// build when there is none, and installs only a binary whose digest and version check out.
describe("secret-mask-shim", () => {
  it("is the command hooks.json runs, and it runs the installed binary", () => {
    const data = tempDir();
    script(join(data, "secret-mask", VERSION, "secret-mask"), 'printf "fake-binary:%s" "$1"');
    const hooks = JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8"));
    const command: string = hooks.hooks.PostToolUse[0].hooks[0].command;
    const result = run(["-c", command], { PATH: process.env["PATH"], HOME: tempDir(), CLAUDE_PLUGIN_ROOT: ROOT, XDG_DATA_HOME: data });
    assert.deepEqual(result, { status: 0, stdout: "fake-binary:hook", stderr: "" });
  });

  it("masks with the Node build when no binary is installed and nothing can install one", () => {
    const bin = tempDir();
    symlinkSync(process.execPath, join(bin, "node"));
    symlinkSync(spawnSync("bash", ["-c", "command -v cat"], { encoding: "utf8" }).stdout.trim(), join(bin, "cat"));
    const result = run([SHIM], { PATH: bin, XDG_DATA_HOME: tempDir() }, "/bin/bash");
    assert.equal(result.status, 0);
    assert.equal(result.stdout, nodeOutput());
    assert.match(result.stdout, /MASKED by secret-mask/);
  });

  describe("never lets an event through unmasked when the binary refuses it", () => {
    const FAKE = "fake-refused-pass-1";
    const withSecret = (stdout: string): string =>
      `{"tool_name":"Bash","tool_input":{"command":"x"},"tool_response":{"stdout":${stdout},"stderr":""}}`;
    const LONE_SURROGATE = withSecret(`"\\ud800 DB_PASSWORD=${FAKE}"`);
    const DEEP = withSecret(`${"[".repeat(200)}"DB_PASSWORD=${FAKE}"${"]".repeat(200)}`);

    function throughShim(binaryBody: string | undefined, input: string) {
      const data = tempDir();
      const target = join(data, "secret-mask", VERSION, "secret-mask");
      if (binaryBody === undefined) {
        mkdirSync(dirname(target), { recursive: true });
        copyFileSync(BINARY, target);
      } else {
        script(target, binaryBody);
      }
      const result = spawnSync("bash", [SHIM], {
        input,
        encoding: "utf8",
        maxBuffer: MAX_OUTPUT,
        env: { PATH: process.env["PATH"], HOME: tempDir(), XDG_DATA_HOME: data },
      });
      const node = spawnSync(process.execPath, [join(ROOT, "dist", "hook.js")], { input, encoding: "utf8", env: {}, maxBuffer: MAX_OUTPUT });
      return { result, node: node.stdout };
    }

    const LONG_YAML = withSecret(`"foo: ${"a".repeat(1_000_100)}\\npassword: ${FAKE}"`);
    const MAX_OUTPUT = 64 * 1024 * 1024;

    // The binary reads a lone surrogate as U+FFFD, where Node keeps it and prints it escaped.
    const cases = [
      ["a lone UTF-16 surrogate", LONE_SURROGATE, (node: string) => node.replace("\\ud800", "�")],
      ["200 levels of nesting", DEEP, (node: string) => node],
      ["a line the binary's regex engine gives up on", LONG_YAML, (node: string) => node],
    ] as const;
    for (const [name, input, expected] of cases) {
      it(`masks an event with ${name}`, () => {
        const { result, node } = throughShim(undefined, input);
        assert.equal(result.status, 0);
        assert.equal(result.stdout, expected(node));
        assert.match(result.stdout, /MASKED by secret-mask/);
        assert.equal(result.stdout.includes(FAKE), false);
      });
    }

    it("answers with the Node build when the binary exits 2", () => {
      const { result, node } = throughShim('cat >/dev/null; echo refused >&2; exit 2', LONE_SURROGATE);
      assert.equal(result.status, 0);
      assert.equal(result.stdout, node);
      assert.equal(result.stdout.includes(FAKE), false);
    });

    it("answers with the Node build when the binary crashes after a partial write", () => {
      const { result, node } = throughShim('cat >/dev/null; printf "{\\"partial"; kill -SEGV $$', DEEP);
      assert.equal(result.status, 0);
      assert.equal(result.stdout, node);
    });

    it("keeps the binary's empty answer for an event with nothing to hide", () => {
      const { result } = throughShim("cat >/dev/null; exit 0", LONE_SURROGATE);
      assert.deepEqual({ status: result.status, stdout: result.stdout }, { status: 0, stdout: "" });
    });
  });

  describe("install", () => {
    function served(asset: string, digest: string) {
      const bin = tempDir();
      const files = tempDir();
      copyFileSync(asset, join(files, "asset"));
      writeFileSync(join(files, "asset.sha256"), `${digest}  asset\n`);
      script(
        join(bin, "curl"),
        `out=""; url=""; while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift ;; http*) url="$1" ;; esac; shift; done
case "$url" in *.sha256) cp "${files}/asset.sha256" "$out" ;; *) cp "${files}/asset" "$out" ;; esac`,
      );
      return { PATH: `${bin}:${process.env["PATH"] ?? ""}`, XDG_DATA_HOME: tempDir() };
    }

    const sha256 = (path: string): string => createHash("sha256").update(readFileSync(path)).digest("hex");
    const installed = (env: { XDG_DATA_HOME: string }): string =>
      join(env.XDG_DATA_HOME, "secret-mask", VERSION, "secret-mask");

    it("places a binary whose digest and version match", () => {
      const env = served(BINARY, sha256(BINARY));
      assert.equal(run([SHIM, "install"], env).status, 0);
      assert.equal(sha256(installed(env)), sha256(BINARY));
      assert.equal(run([SHIM], env).stdout, nodeOutput());
    });

    it("refuses a download whose digest does not match its sidecar", () => {
      const env = served(BINARY, "0".repeat(64));
      assert.equal(run([SHIM, "install"], env).status, 1);
      assert.equal(existsSync(installed(env)), false);
    });

    it("refuses a binary that reports another version", () => {
      const other = join(tempDir(), "other");
      script(other, 'echo "0.0.1"');
      const env = served(other, sha256(other));
      assert.equal(run([SHIM, "install"], env).status, 1);
      assert.equal(existsSync(installed(env)), false);
    });
  });

  it("pins the version every manifest carries", () => {
    const cargo = /\[workspace\.package\][^[]*?version = "([^"]+)"/.exec(readFileSync(join(ROOT, "Cargo.toml"), "utf8"))?.[1];
    const manifest = (path: string): unknown => JSON.parse(readFileSync(join(ROOT, path), "utf8")).version;
    assert.deepEqual(
      [cargo, manifest("package.json"), manifest(".claude-plugin/plugin.json")],
      [VERSION, VERSION, VERSION],
    );
  });
});
