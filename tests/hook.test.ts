import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

const HOOK = join(import.meta.dirname, "..", "src", "hook.ts");
const MASK = "[MASKED by secret-mask: original value hidden for security]";
const WITHHELD =
  "[WITHHELD by secret-mask: this output could not be checked, so it was hidden for security]";
const FAKE_VALUES = ["fake-db-pass-7f3a", "fake-api-key-91bc"];
const ENV_TEXT = `# settings\nDB_PASSWORD=${FAKE_VALUES[0]}\nAPI_KEY="${FAKE_VALUES[1]}"\n`;

function run(stdin: string) {
  const result = spawnSync(process.execPath, [HOOK], { input: stdin, encoding: "utf8" });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function readResponse(filePath: string, content: unknown) {
  const lines = typeof content === "string" ? content.split("\n").length : 0;
  return {
    type: "text",
    file: { filePath, content, numLines: lines, startLine: 1, totalLines: lines },
  };
}

function payload(toolName: string, filePath: string, toolResponse: unknown): string {
  return JSON.stringify({
    session_id: "s",
    transcript_path: "/t",
    cwd: "/c",
    hook_event_name: "PostToolUse",
    tool_name: toolName,
    tool_input: { file_path: filePath },
    tool_response: toolResponse,
  });
}

describe("hook entry", () => {
  let dir = "";
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "secret-mask-hook-"));
  });
  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("masks every value of a Read of an env file and keeps the response shape", () => {
    const filePath = join(dir, ".env");
    writeFileSync(filePath, ENV_TEXT);
    const response = readResponse(filePath, ENV_TEXT);
    const { status, stdout } = run(payload("Read", filePath, response));
    assert.equal(status, 0);
    const out = JSON.parse(stdout);
    assert.equal(out.hookSpecificOutput.hookEventName, "PostToolUse");
    assert.deepEqual(out.hookSpecificOutput.updatedToolOutput, {
      ...response,
      file: {
        ...response.file,
        content: `# settings\nDB_PASSWORD=${MASK}\nAPI_KEY=${MASK}\n`,
      },
    });
    for (const fake of FAKE_VALUES) {
      assert.equal(stdout.includes(fake), false);
    }
  });

  it("returns nothing for a Read of a file that is not an env file", () => {
    const filePath = join(dir, "notes.txt");
    const { status, stdout } = run(payload("Read", filePath, readResponse(filePath, ENV_TEXT)));
    assert.equal(status, 0);
    assert.equal(stdout, "");
  });

  it("returns nothing for a Read of an env file with nothing to hide", () => {
    const filePath = join(dir, ".env.example");
    const { status, stdout } = run(
      payload("Read", filePath, readResponse(filePath, "# only a comment\n")),
    );
    assert.equal(status, 0);
    assert.equal(stdout, "");
  });

  it("returns nothing for another tool even on an env path", () => {
    const filePath = join(dir, ".env");
    const { status, stdout } = run(payload("Bash", filePath, readResponse(filePath, ENV_TEXT)));
    assert.equal(status, 0);
    assert.equal(stdout, "");
  });

  it("judges a symlink by the path it was given, not its target", () => {
    const target = join(dir, "notes.txt");
    writeFileSync(target, ENV_TEXT);
    const linkPath = join(mkdtempSync(join(dir, "linkdir-")), ".env");
    symlinkSync(target, linkPath);
    const { status, stdout } = run(payload("Read", linkPath, readResponse(linkPath, ENV_TEXT)));
    assert.equal(status, 0);
    for (const fake of FAKE_VALUES) {
      assert.equal(stdout.includes(fake), false);
    }
    assert.equal(stdout.includes(MASK), true);
  });

  it("withholds every string leaf when the content cannot be read", () => {
    const filePath = join(dir, ".env");
    for (const content of [undefined, 42]) {
      const response = readResponse(filePath, content);
      const { status, stdout } = run(payload("Read", filePath, response));
      assert.equal(status, 0);
      assert.deepEqual(JSON.parse(stdout).hookSpecificOutput.updatedToolOutput, {
        type: WITHHELD,
        file: {
          filePath: WITHHELD,
          ...(content === undefined ? {} : { content }),
          numLines: 0,
          startLine: 1,
          totalLines: 0,
        },
      });
    }
  });

  describe("withholds a Read of an env file whose response has an unexpected shape", () => {
    const fake = FAKE_VALUES[0] as string;

    function updated(toolResponse: unknown) {
      const filePath = join(dir, ".env");
      const { status, stdout } = run(payload("Read", filePath, toolResponse));
      assert.equal(status, 0);
      assert.equal(stdout.includes(fake), false);
      return JSON.parse(stdout).hookSpecificOutput.updatedToolOutput;
    }

    it("replaces a string tool_response with the withheld text", () => {
      assert.deepEqual(updated(fake), WITHHELD);
    });

    it("withholds the string items of an array tool_response and keeps the number", () => {
      assert.deepEqual(updated([fake, 7]), [WITHHELD, 7]);
    });

    it("withholds every string leaf when file is a string", () => {
      assert.deepEqual(updated({ type: "text", file: fake }), { type: WITHHELD, file: WITHHELD });
    });

    it("keeps a null file and withholds the string in a sibling field", () => {
      assert.deepEqual(updated({ file: null, note: fake }), { file: null, note: WITHHELD });
    });
  });

  it("prints null as the updated output and no fake value when tool_response is null", () => {
    const filePath = join(dir, ".env");
    const { status, stdout } = run(payload("Read", filePath, null));
    assert.equal(status, 0);
    assert.equal(stdout.includes(FAKE_VALUES[0] as string), false);
    assert.equal(JSON.parse(stdout).hookSpecificOutput.updatedToolOutput, null);
  });

  it("exits 2 with a reason when stdin is not JSON", () => {
    const { status, stdout, stderr } = run("not json");
    assert.equal(status, 2);
    assert.equal(stdout, "");
    assert.match(stderr.trim(), /^[^\n]+$/);
  });

  it("exits 2 with a reason when the JSON has no tool_name", () => {
    const { status, stdout, stderr } = run(JSON.stringify({ tool_input: {} }));
    assert.equal(status, 2);
    assert.equal(stdout, "");
    assert.match(stderr.trim(), /tool_name/);
  });
});
