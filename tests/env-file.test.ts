import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isEnvFile, maskEnvFileGrep, maskEnvFileText, MASK_TEXT } from "../src/masking/index.ts";

describe("isEnvFile", () => {
  const yes = ["/x/.env", "/x/.env.example", "/x/.env.local", "/x/.env.production.local"];
  const no = [
    "/x/.envrc",
    "/x/app.env",
    "/x/env.ts",
    "/x/.environment",
    "/x/.ENV",
    "/x/.env.d/notes.txt",
    "/x/.env/",
    "",
    "/",
  ];
  for (const path of yes) {
    it(`recognizes ${path}`, () => assert.equal(isEnvFile(path), true));
  }
  for (const path of no) {
    it(`rejects ${JSON.stringify(path)}`, () => assert.equal(isEnvFile(path), false));
  }
});

describe("maskEnvFileText", () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ["plain pair", "KEY=value", `KEY=${MASK_TEXT}`],
    ["export prefix", "export KEY=value", `export KEY=${MASK_TEXT}`],
    ["spaces around equals", "KEY = value", `KEY = ${MASK_TEXT}`],
    ["double quoted", 'KEY="a b"', `KEY=${MASK_TEXT}`],
    ["single quoted", "KEY='a b'", `KEY=${MASK_TEXT}`],
    ["trailing comment", "KEY=val # note", `KEY=${MASK_TEXT} # note`],
    ["hash inside value", "KEY=a#b", `KEY=${MASK_TEXT}`],
    ["quoted value with trailing comment", 'KEY="a b" # note', `KEY=${MASK_TEXT} # note`],
    ["bare line", "dGhpcyBpcyBhIHNlY3JldA==", MASK_TEXT],
    [
      "multi-line double quoted",
      'KEY="line1\nline2\nline3"\nNEXT=v',
      `KEY=${MASK_TEXT}\n${MASK_TEXT}\n${MASK_TEXT}\nNEXT=${MASK_TEXT}`,
    ],
    ["CRLF preserved", "A=1\r\nB=2\r\n", `A=${MASK_TEXT}\r\nB=${MASK_TEXT}\r\n`],
    ["escaped quote inside value", 'KEY="a\\"b"', `KEY=${MASK_TEXT}`],
    ["junk after closing quote", 'KEY="a"tail', `KEY=${MASK_TEXT}`],
  ];
  for (const [title, input, expected] of cases) {
    it(`masks: ${title}`, () => {
      const result = maskEnvFileText(input);
      assert.equal(result.text, expected);
      assert.equal(result.changed, true);
    });
  }

  const unchanged = [
    "KEY=",
    'KEY=""',
    "KEY=''",
    "KEY= # only a comment",
    "# comment",
    "",
    "\n\n",
    "  # indented comment\n\nKEY=\n",
  ];
  for (const input of unchanged) {
    it(`leaves ${JSON.stringify(input)} unchanged`, () => {
      assert.deepEqual(maskEnvFileText(input), { text: input, changed: false });
    });
  }
});

describe("maskEnvFileGrep", () => {
  const grep = (path: string, response: unknown) =>
    maskEnvFileGrep("Grep", { path, pattern: "." }, response);
  const content = (text: string) => ({
    mode: "content",
    numFiles: 1,
    filenames: ["/x/.env"],
    content: text,
    numLines: 2,
    totalLines: 2,
  });

  it("masks every value of the rows of a searched env file", () => {
    const response = content("2:APP_NAME=fake-app\n3:DB_HOST=fake-host");
    assert.deepEqual(grep("/x/.env", response), {
      ...response,
      content: `2:APP_NAME=${MASK_TEXT}\n3:DB_HOST=${MASK_TEXT}`,
    });
  });

  it("masks context rows and keeps group separators", () => {
    const response = content("1-A=fake-one\n2:B=fake-two\n--\n9-# note");
    assert.deepEqual(grep("/x/.env.local", response), {
      ...response,
      content: `1-A=${MASK_TEXT}\n2:B=${MASK_TEXT}\n--\n9-# note`,
    });
  });

  it("masks a row that does not look like a numbered row of a searched env file", () => {
    const response = content("fake-continuation-line");
    assert.deepEqual(grep("/x/.env", response), { ...response, content: MASK_TEXT });
  });

  it("masks only the rows of env files when several files are searched", () => {
    const response = content("src/a.ts:4:const x = 1\nconfig/.env.local:7:PORT=3000\nsrc/a.ts-5-y");
    assert.deepEqual(grep("/x", response), {
      ...response,
      content: `src/a.ts:4:const x = 1\nconfig/.env.local:7:PORT=${MASK_TEXT}\nsrc/a.ts-5-y`,
    });
  });

  it("masks a context row of an env file in a multi-file result", () => {
    const response = content("a/.env-3-KEY=fake-one");
    assert.deepEqual(grep("/x", response), {
      ...response,
      content: `a/.env-3-KEY=${MASK_TEXT}`,
    });
  });

  it("finds the env file path in a row whose directory name holds a number", () => {
    const response = content("dir-12-x/.env:3:KEY=fake-one");
    assert.deepEqual(grep("/x", response), {
      ...response,
      content: `dir-12-x/.env:3:KEY=${MASK_TEXT}`,
    });
  });

  it("leaves rows of other files and a search path that is not an env file", () => {
    assert.equal(grep("/x/.env.d/notes.txt", content("2:KEY=fake-one")), undefined);
    assert.equal(grep("/x", content("src/a.ts:4:KEY=fake-one")), undefined);
  });

  it("leaves other output modes and other tools", () => {
    const base = { mode: "files_with_matches", filenames: ["/x/.env"], numFiles: 1 };
    assert.equal(grep("/x/.env", base), undefined);
    assert.equal(grep("/x/.env", { ...content("/x/.env:3"), mode: "count" }), undefined);
    assert.equal(maskEnvFileGrep("Bash", { path: "/x/.env" }, content("2:K=v")), undefined);
  });

  it("leaves a result whose content is not a string", () => {
    assert.equal(grep("/x/.env", { mode: "content", content: 5 }), undefined);
    assert.equal(grep("/x/.env", "text"), undefined);
  });

  it("returns nothing when the rows hold nothing to hide", () => {
    assert.equal(grep("/x/.env", content("2:# note\n3:KEY=")), undefined);
  });
});
