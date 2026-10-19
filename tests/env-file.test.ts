import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isEnvFile, maskEnvFileText, MASK_TEXT } from "../src/masking/index.ts";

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
