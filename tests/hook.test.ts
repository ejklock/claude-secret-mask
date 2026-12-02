import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

// The shipped build, the file hooks.json runs; build.test.ts proves it matches src.
const HOOK = join(import.meta.dirname, "..", "dist", "hook.js");
const MASK = "[MASKED by secret-mask: original value hidden for security]";
const WITHHELD =
  "[WITHHELD by secret-mask: this output could not be checked, so it was hidden for security]";
const FAKE_VALUES = ["fake-db-pass-7f3a", "fake-api-key-91bc"];
const ENV_TEXT = `# settings\nDB_PASSWORD=${FAKE_VALUES[0]}\nAPI_KEY="${FAKE_VALUES[1]}"\n`;

const PLAIN_TEXT = "APP_NAME=fake-app\nPORT=3000\n";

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
    const { status, stdout } = run(payload("Read", filePath, readResponse(filePath, PLAIN_TEXT)));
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
    const { status, stdout } = run(payload("Bash", filePath, readResponse(filePath, PLAIN_TEXT)));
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

describe("hook entry for Read, Bash and Grep results", () => {
  // Assembled at run time so no source line is itself a token.
  const token = "gh" + "p_" + "aB3".repeat(12);
  const bash = (stdout: string, stderr: string) => ({
    stdout,
    stderr,
    interrupted: false,
    isImage: false,
    noOutputExpected: false,
  });
  const toolCall = (toolName: string, toolInput: unknown, toolResponse: unknown): string =>
    JSON.stringify({
      session_id: "s",
      transcript_path: "/t",
      cwd: "/c",
      hook_event_name: "PostToolUse",
      tool_name: toolName,
      tool_input: toolInput,
      tool_response: toolResponse,
    });
  const updated = (stdin: string) => {
    const { status, stdout } = run(stdin);
    assert.equal(status, 0);
    assert.equal(stdout.includes(token), false);
    return stdout === "" ? undefined : JSON.parse(stdout).hookSpecificOutput.updatedToolOutput;
  };

  it("masks Bash stdout and stderr and keeps the other fields", () => {
    const response = bash(`out ${token}\nDB_PASSWORD=fake-value-one`, `err ${token}`);
    assert.deepEqual(updated(toolCall("Bash", { command: "env" }, response)), {
      ...response,
      stdout: `out ${MASK}\nDB_PASSWORD=${MASK}`,
      stderr: `err ${MASK}`,
    });
  });

  it("masks a token in a Read of a file that is not an env file and keeps the rest", () => {
    const response = readResponse("/x/notes.txt", `line one\nkey ${token}\n`);
    assert.deepEqual(updated(toolCall("Read", { file_path: "/x/notes.txt" }, response)), {
      ...response,
      file: { ...response.file, content: `line one\nkey ${MASK}\n` },
    });
  });

  it("masks the values of an env file with the env rule and a token in its comment", () => {
    const text = `# ${token}\nDB_HOST=fake-host\n`;
    const response = readResponse("/x/.env", text);
    assert.deepEqual(updated(toolCall("Read", { file_path: "/x/.env" }, response)), {
      ...response,
      file: { ...response.file, content: `# ${MASK}\nDB_HOST=${MASK}\n` },
    });
  });

  it("masks Grep content and keeps the file names and the counts", () => {
    const response = {
      mode: "content",
      numFiles: 2,
      filenames: ["/x/a.ts", "/x/.env"],
      content: `/x/a.ts:1:const t = "${token}"\n/x/.env:2:APP_NAME=fake-app`,
      numLines: 2,
      totalLines: 2,
    };
    assert.deepEqual(updated(toolCall("Grep", { pattern: ".", path: "/x" }, response)), {
      ...response,
      content: `/x/a.ts:1:const t = "${MASK}"\n/x/.env:2:APP_NAME=${MASK}`,
    });
  });

  it("masks every row of a Grep of a single env file", () => {
    const response = {
      mode: "content",
      numFiles: 1,
      filenames: ["/x/.env"],
      content: "2:APP_NAME=fake-app\n3:DB_HOST=fake-host",
      numLines: 2,
      totalLines: 2,
    };
    assert.deepEqual(updated(toolCall("Grep", { pattern: ".", path: "/x/.env" }, response)), {
      ...response,
      content: `2:APP_NAME=${MASK}\n3:DB_HOST=${MASK}`,
    });
  });

  describe("returns exit 0 and nothing when there is nothing to hide", () => {
    const cases: ReadonlyArray<readonly [string, unknown, unknown]> = [
      ["Bash", { command: "ls" }, bash("a.txt\nb.txt\n", "")],
      ["Read", { file_path: "/x/a.txt" }, readResponse("/x/a.txt", "hello\n")],
      [
        "Grep",
        { pattern: "a", path: "/x" },
        { mode: "content", numFiles: 1, filenames: ["/x/a.ts"], content: "/x/a.ts:1:a", numLines: 1 },
      ],
      [
        "Grep",
        { pattern: "a", path: "/x" },
        { mode: "files_with_matches", filenames: ["/x/a.ts"], numFiles: 1, totalFiles: 1 },
      ],
    ];
    for (const [toolName, input, response] of cases) {
      it(toolName, () => {
        const { status, stdout } = run(toolCall(toolName, input, response));
        assert.equal(status, 0);
        assert.equal(stdout, "");
      });
    }
  });

  it("returns nothing for the results of Edit and Write even with a token inside", () => {
    for (const toolName of ["Edit", "Write"]) {
      const response = { filePath: "/x/a.txt", content: `value ${token}`, structuredPatch: [] };
      const { status, stdout } = run(toolCall(toolName, { file_path: "/x/a.txt" }, response));
      assert.equal(status, 0);
      assert.equal(stdout, "");
    }
  });

  it("changes nothing when its own masked output is fed back", () => {
    const inputs: ReadonlyArray<readonly [string, unknown, unknown]> = [
      ["Bash", { command: "env" }, bash(`${token}\nAPI_KEY=fake-value-one`, `Authorization: Bearer ${token}`)],
      ["Read", { file_path: "/x/.env" }, readResponse("/x/.env", `# ${token}\nA=1\n`)],
      [
        "Grep",
        { pattern: ".", path: "/x/.env" },
        { mode: "content", numFiles: 1, filenames: ["/x/.env"], content: "2:A=1", numLines: 1 },
      ],
    ];
    for (const [toolName, input, response] of inputs) {
      const first = updated(toolCall(toolName, input, response));
      assert.notEqual(first, undefined);
      const again = run(toolCall(toolName, input, first));
      assert.equal(again.status, 0);
      assert.equal(again.stdout, "");
    }
  });

  it("registers the hook for exactly Read, Bash and Grep", () => {
    const config = JSON.parse(
      readFileSync(join(import.meta.dirname, "..", "hooks", "hooks.json"), "utf8"),
    );
    assert.equal(config.hooks.PostToolUse[0].matcher, "Read|Bash|Grep");
  });
});

describe("hook entry applies the yaml scalar rule by file", () => {
  const call = (toolName: string, toolInput: unknown, toolResponse: unknown) => {
    const { status, stdout } = run(
      JSON.stringify({
        session_id: "s",
        transcript_path: "/t",
        cwd: "/c",
        hook_event_name: "PostToolUse",
        tool_name: toolName,
        tool_input: toolInput,
        tool_response: toolResponse,
      }),
    );
    assert.equal(status, 0);
    return stdout === "" ? undefined : JSON.parse(stdout).hookSpecificOutput.updatedToolOutput;
  };
  const readContent = (filePath: string, content: string): unknown => {
    const out = call("Read", { file_path: filePath }, readResponse(filePath, content));
    return out === undefined ? content : out.file.content;
  };
  const grepContent = (path: string, content: string): unknown => {
    const response = { mode: "content", numFiles: 1, filenames: [path], content, numLines: 1, totalLines: 1 };
    const out = call("Grep", { pattern: ".", path }, response);
    if (out !== undefined) {
      assert.deepEqual({ ...out, content }, response);
    }
    return out === undefined ? content : out.content;
  };

  it("masks a plain scalar in a yaml file", () =>
    assert.equal(readContent("/p/config.yaml", "password: hunter2-fake"), `password: ${MASK}`));
  it("leaves code lines in a code file", () => {
    const code = "  token: req.token\n  password: hunter2-fake";
    assert.equal(readContent("/p/app.ts", code), code);
    assert.equal(readContent("/p/types.d.ts", code), code);
    assert.equal(readContent("/p/A.TS", code), code);
  });
  it("masks a quoted value and an unquoted assignment in a code file", () => {
    assert.equal(readContent("/p/app.ts", '  password: "fake-value-one"'), `  password: "${MASK}"`);
    assert.equal(
      readContent("/p/app.ts", "const k = 'x'; DB_PASSWORD=fake-value-one"),
      `const k = 'x'; DB_PASSWORD=${MASK}`,
    );
  });
  it("covers a file without a code extension", () => {
    assert.equal(readContent("/p/Dockerfile", "password: hunter2-fake"), `password: ${MASK}`);
    assert.equal(readContent("/p/settings.ini", "password: hunter2-fake"), `password: ${MASK}`);
  });
  it("masks a plain scalar in Bash output", () => {
    const response = { stdout: "password: hunter2-fake", stderr: "", interrupted: false };
    assert.equal(call("Bash", { command: "cat x" }, response).stdout, `password: ${MASK}`);
  });

  it("uses the path prefix of each Grep row", () => {
    const rows = [
      "config/app.yml:3:password: hunter2-fake",
      "src/a.ts:3:  password: hunter2-fake",
      "src/a.ts:4:  password: 'fake-value-one'",
      "config/app.yml-4-token: fake-value-two",
    ].join("\n");
    assert.equal(
      grepContent("/x", rows),
      [
        `config/app.yml:3:password: ${MASK}`,
        "src/a.ts:3:  password: hunter2-fake",
        `src/a.ts:4:  password: '${MASK}'`,
        `config/app.yml-4-token: ${MASK}`,
      ].join("\n"),
    );
  });
  it("uses the searched file for rows without a path", () => {
    assert.equal(grepContent("config/app.yml", "3:password: hunter2-fake"), `3:password: ${MASK}`);
    assert.equal(grepContent("src/a.ts", "3:  token: hunter2-fake"), "3:  token: hunter2-fake");
  });
});

describe("hook entry hides known values and env-file commands", () => {
  const DB_VALUE = "fake-db-value-0001";
  const ENV_VALUE = "fake-service-token-0002";
  let project = "";
  before(() => {
    project = mkdtempSync(join(tmpdir(), "secret-mask-known-hook-"));
    writeFileSync(
      join(project, ".env"),
      `DB_PASSWORD=${DB_VALUE}\nAPP_NAME=fake-app-name\n`,
    );
  });
  after(() => {
    rmSync(project, { recursive: true, force: true });
  });

  function runWith(cwd: string | undefined, env: Record<string, string>, call: object) {
    const input = JSON.stringify({
      session_id: "s",
      transcript_path: "/t",
      hook_event_name: "PostToolUse",
      ...(cwd === undefined ? {} : { cwd }),
      ...call,
    });
    const result = spawnSync(process.execPath, [HOOK], { input, encoding: "utf8", env });
    const updated =
      result.stdout === "" ? undefined : JSON.parse(result.stdout).hookSpecificOutput.updatedToolOutput;
    return { status: result.status, stdout: result.stdout, updated };
  }

  const baseEnv = { PATH: process.env["PATH"] ?? "", SERVICE_TOKEN: ENV_VALUE };
  const bashCall = (command: string, stdout: string) => ({
    tool_name: "Bash",
    tool_input: { command },
    tool_response: { stdout, stderr: "", interrupted: false },
  });

  it("masks a .env value printed under another name in Bash output", () => {
    const run1 = runWith(project, baseEnv, bashCall("env", `OTHER=${DB_VALUE}\nHOME=/h\n`));
    assert.equal(run1.status, 0);
    assert.deepEqual(run1.updated, {
      stdout: `OTHER=${MASK}\nHOME=/h\n`,
      stderr: "",
      interrupted: false,
    });
    assert.equal(run1.stdout.includes(DB_VALUE), false);
  });

  it("masks a .env value in a Read of a file that is not an env file", () => {
    const response = readResponse("/x/notes.txt", `note ${DB_VALUE} end\n`);
    const out = runWith(project, baseEnv, {
      tool_name: "Read",
      tool_input: { file_path: "/x/notes.txt" },
      tool_response: response,
    });
    assert.deepEqual(out.updated, {
      ...response,
      file: { ...response.file, content: `note ${MASK} end\n` },
    });
    assert.equal(out.stdout.includes(DB_VALUE), false);
  });

  it("masks a .env value in a Grep row", () => {
    const response = {
      mode: "content",
      numFiles: 1,
      filenames: ["/x/a.txt"],
      content: `/x/a.txt:4:see ${DB_VALUE}`,
      numLines: 1,
      totalLines: 1,
    };
    const out = runWith(project, baseEnv, {
      tool_name: "Grep",
      tool_input: { pattern: "see", path: "/x" },
      tool_response: response,
    });
    assert.deepEqual(out.updated, { ...response, content: `/x/a.txt:4:see ${MASK}` });
  });

  it("masks the value of a secret-named variable of the hook's environment", () => {
    const out = runWith(project, baseEnv, bashCall("printenv X", `${ENV_VALUE}\n`));
    assert.deepEqual(out.updated, { stdout: `${MASK}\n`, stderr: "", interrupted: false });
  });

  it("masks the environment value when the input has no cwd", () => {
    const out = runWith(undefined, baseEnv, bashCall("printenv X", `${ENV_VALUE}\n`));
    assert.deepEqual(out.updated, { stdout: `${MASK}\n`, stderr: "", interrupted: false });
    const dbValue = runWith(undefined, baseEnv, bashCall("env", `${DB_VALUE}\n`));
    assert.equal(dbValue.updated, undefined);
  });

  it("masks every key of a Bash command that prints an env file", () => {
    const out = runWith(project, baseEnv, bashCall("cat .env", "APP_NAME=fake-app-name\nPORT=3000\n"));
    assert.deepEqual(out.updated, {
      stdout: `APP_NAME=${MASK}\nPORT=${MASK}\n`,
      stderr: "",
      interrupted: false,
    });
    assert.equal(out.stdout.includes("fake-app-name"), false);
  });

  it("prints nothing when there is nothing to hide", () => {
    const out = runWith(project, baseEnv, bashCall("ls", "a.txt\nb.txt\n"));
    assert.equal(out.status, 0);
    assert.equal(out.stdout, "");
  });

  it("exits 0 with a malformed or unreadable env file in cwd", () => {
    const dir = mkdtempSync(join(tmpdir(), "secret-mask-bad-env-"));
    try {
      writeFileSync(join(dir, ".env"), 'DB_PASSWORD="never closed\n=\n');
      mkdirSync(join(dir, ".env.d"));
      writeFileSync(join(dir, ".env.local"), "API_TOKEN=fake-unreadable-1\n");
      chmodSync(join(dir, ".env.local"), 0o000);
      try {
        const out = runWith(dir, baseEnv, bashCall("env", "HOME=/h\n"));
        assert.equal(out.status, 0);
        assert.equal(out.stdout, "");
      } finally {
        chmodSync(join(dir, ".env.local"), 0o600);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
