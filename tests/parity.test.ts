import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { ASSIGNMENTS, CASES, ENV_LINES, PROSE, TOKENS } from "./fixtures/parity-cases.ts";
import type { ParityCase } from "./fixtures/parity-cases.ts";

const ROOT = join(import.meta.dirname, "..");
const JS_HOOK = join(ROOT, "dist", "hook.js");
const BINARY = process.env["SECRET_MASK_BIN"] ?? join(ROOT, "target", "release", "secret-mask");
const RANDOM_CASES = 200;

type Outcome = { readonly status: number | null; readonly stdout: string; readonly stderr: string };

function outcome(command: string, args: readonly string[], stdin: string | Buffer, env: NodeJS.ProcessEnv): Outcome {
  const input = typeof stdin === "string" ? Buffer.from(stdin, "utf8") : stdin;
  const result = spawnSync(command, args, { input, env, maxBuffer: 64 * 1024 * 1024 });
  return {
    status: result.status,
    stdout: result.stdout.toString("latin1"),
    stderr: result.stderr.toString("latin1"),
  };
}

const dirs: string[] = [];
after(() => {
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Runs one case through dist/hook.js and the binary with the same stdin, files and env. */
function compare(testCase: ParityCase): void {
  const dir = mkdtempSync(join(tmpdir(), "secret-mask-parity-"));
  dirs.push(dir);
  for (const [name, text] of Object.entries(testCase.files ?? {})) {
    writeFileSync(join(dir, name), text);
  }
  const { input } = testCase;
  const stdin =
    typeof input === "string" || Buffer.isBuffer(input)
      ? input
      : JSON.stringify({ session_id: "s", hook_event_name: "PostToolUse", cwd: dir, ...input });
  const env = { PATH: process.env["PATH"] ?? "", ...testCase.env };
  const expected = outcome(process.execPath, [JS_HOOK], stdin, env);
  const actual = outcome(BINARY, ["hook"], stdin, env);
  assert.deepEqual(actual, expected, `case "${testCase.name}" differs`);
}

/** mulberry32: a small seeded generator, so a failing random case can be replayed. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEPARATORS = ["\n", "\r\n", " ", "\r", " ", "", "\t", ": ", "=", " ", "﻿", "\u0085"];
const FILES = ["/p/.env", "/p/.env.prod", "/p/notes.txt", "/p/a.ts", "/p/c.yaml", "/p/dir", "/p/x.env"];
const COMMANDS = ["cat .env", "echo hi", "cat '.env.local' | sort", "ls -la", "env"];

function randomCase(random: () => number, index: number): ParityCase {
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  const pool = pick([TOKENS, ASSIGNMENTS, ENV_LINES, PROSE, [...TOKENS, ...ASSIGNMENTS, ...ENV_LINES, ...PROSE]]);
  const parts = Array.from({ length: 1 + Math.floor(random() * 6) }, () => pick(pool) + pick(SEPARATORS));
  const text = parts.join("");
  const file = pick(FILES);
  const tool = pick(["Read", "Bash", "Grep", "Grep-rows"]);
  const input =
    tool === "Read"
      ? { tool_name: "Read", tool_input: { file_path: file }, tool_response: { type: "text", file: { filePath: file, content: text } } }
      : tool === "Bash"
        ? { tool_name: "Bash", tool_input: { command: pick(COMMANDS) }, tool_response: { stdout: text, stderr: pick(["", text]) } }
        : {
            tool_name: "Grep",
            tool_input: { path: file },
            tool_response: {
              mode: "content",
              content: tool === "Grep" ? text : parts.map((part, row) => `${pick([file, `${file}/.env`, ""])}${pick([":", "-"])}${row + 1}${pick([":", "-"])}${part}`).join("\n"),
            },
          };
  return {
    name: `random #${index}`,
    input,
    ...(random() < 0.3 ? { files: { ".env": pick(ENV_LINES.concat(ASSIGNMENTS)) } } : {}),
    ...(random() < 0.3 ? { env: { APP_TOKEN: pick(PROSE) } } : {}),
  };
}

// Proves: the binary answers every hook event exactly as dist/hook.js does (stdout, stderr,
// exit status), so moving the hook to the binary changes no masking decision.
describe("the binary and dist/hook.js", () => {
  it("are both built", () => {
    assert.ok(existsSync(BINARY), `no binary at ${BINARY}: run cargo build --release`);
  });

  for (const testCase of CASES) {
    it(`agree on ${testCase.name}`, () => {
      compare(testCase);
    });
  }

  it(`agree on ${RANDOM_CASES} random events`, () => {
    const seed = Number(process.env["PARITY_SEED"] ?? Math.floor(Math.random() * 2 ** 32));
    const random = generator(seed);
    for (let index = 0; index < RANDOM_CASES; index++) {
      const testCase = randomCase(random, index);
      try {
        compare(testCase);
      } catch (error) {
        throw new Error(`replay with PARITY_SEED=${seed}: ${String(error)}`, { cause: error });
      }
    }
  });
});
