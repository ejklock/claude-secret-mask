import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MASK_TEXT } from "../src/masking/index.ts";
import { isSecretName, maskSecretAssignments } from "../src/masking/secret-assignments.ts";

describe("isSecretName", () => {
  const yes = [
    "DB_PASSWORD",
    "GITHUB_TOKEN",
    "client_secret",
    "apiKey",
    "API_KEY",
    "STRIPE_KEY",
    "SECRET_KEY_BASE",
    "db.pass",
    "x-auth-token",
    "DATABASE_DSN",
    "PASSWORD",
    "clientSecrets",
    "DB_SALT",
    "aws_credentials",
  ];
  const no = [
    "PWD",
    "OLDPWD",
    "MAX_TOKENS",
    "TOKENIZER",
    "KEYBOARD",
    "KEY_ID",
    "AUTHOR",
    "PASSPORT",
    "username",
    "PATH",
  ];
  for (const name of yes) {
    it(`treats ${name} as secret-named`, () => assert.equal(isSecretName(name), true));
  }
  for (const name of no) {
    it(`treats ${name} as not secret-named`, () => assert.equal(isSecretName(name), false));
  }
});

describe("maskSecretAssignments", () => {
  const masked: ReadonlyArray<readonly [string, string, string]> = [
    ["unquoted value", "DB_PASSWORD=hunter2-fake", `DB_PASSWORD=${MASK_TEXT}`],
    ["export line", "export API_KEY=fake-value-one", `export API_KEY=${MASK_TEXT}`],
    ["grep row", "path/a.sh:3:TOKEN=fake-value-one", `path/a.sh:3:TOKEN=${MASK_TEXT}`],
    [
      "docker env string",
      '"Env":["DB_PASSWORD=fake-value-one","X=1"]',
      `"Env":["DB_PASSWORD=${MASK_TEXT}","X=1"]`,
    ],
    ["json string", '{"client_secret": "fake-value-one"}', `{"client_secret": "${MASK_TEXT}"}`],
    ["single quoted yaml", "password: 'fake value'", `password: '${MASK_TEXT}'`],
    ["code assignment", 'apiKey = "fake-value-one"', `apiKey = "${MASK_TEXT}"`],
    [
      "yaml plain scalar with comment",
      "api_key: fake-value-one # note",
      `api_key: ${MASK_TEXT} # note`,
    ],
    ["yaml list item", "  - password: fake-value-one", `  - password: ${MASK_TEXT}`],
    ["query string", "?token=fake-value-one&x=1", `?token=${MASK_TEXT}&x=1`],
    ["two lines", "A=1\nSECRET=fake-value-one\nB=2", `A=1\nSECRET=${MASK_TEXT}\nB=2`],
  ];
  for (const [title, input, expected] of masked) {
    it(`masks: ${title}`, () => assert.equal(maskSecretAssignments(input), expected));
  }

  const unchanged = [
    "password = get_password()",
    "if (password==x)",
    "PASSWORD=",
    'TOKEN=""',
    "API_KEY=$API_KEY",
    "API_KEY=${API_KEY}",
    'token: "{{ vault_token }}"',
    "MAX_TOKENS=4096",
    `PASSWORD=${MASK_TEXT}`,
    `password: '${MASK_TEXT}'`,
    "password:",
    "password: ",
    "username=fake-value-one",
  ];
  for (const input of unchanged) {
    it(`leaves ${JSON.stringify(input)}`, () => assert.equal(maskSecretAssignments(input), input));
  }
});

describe("maskSecretAssignments yaml scalar rule without a file", () => {
  const masked: ReadonlyArray<readonly [string, string, string]> = [
    ["a literal", "password: hunter2-fake", `password: ${MASK_TEXT}`],
    ["a literal with a comment", "  - api_key: fake-value-one # note", `  - api_key: ${MASK_TEXT} # note`],
    ["a dotted literal", "token: fake.value.one", `token: ${MASK_TEXT}`],
    ["an unquoted assignment", "DB_PASSWORD=fake-value-one", `DB_PASSWORD=${MASK_TEXT}`],
    ["a quoted value", 'password: "fake-value-one"', `password: "${MASK_TEXT}"`],
  ];
  for (const [title, input, expected] of masked) {
    it(`masks ${title}`, () => assert.equal(maskSecretAssignments(input), expected));
  }

  const unchanged = [
    "  password: string;",
    "token: string",
    "salt: Buffer;",
    "apiKey: str,",
    "secret: unknown",
    "password: fake-value-one;",
    "token: req.token,",
  ];
  for (const input of unchanged) {
    it(`leaves ${JSON.stringify(input)} as a type or a statement`, () =>
      assert.equal(maskSecretAssignments(input), input));
  }
});

describe("maskSecretAssignments by file", () => {
  const yamlLine = "password: hunter2-fake";
  for (const file of ["/p/app.ts", "/p/types.d.ts", "/p/A.TS", "/p/x.py", "/p/x.jsx"]) {
    it(`skips the yaml scalar rule for the code file ${file}`, () =>
      assert.equal(maskSecretAssignments(yamlLine, file), yamlLine));
  }
  for (const file of ["/p/config.yaml", "/p/Dockerfile", "/p/settings.ini", "/p/ts"]) {
    it(`applies the yaml scalar rule for ${file}`, () =>
      assert.equal(maskSecretAssignments(yamlLine, file), `password: ${MASK_TEXT}`));
  }
  it("keeps the quoted and unquoted rules on for a code file", () => {
    assert.equal(
      maskSecretAssignments('password: "fake-value-one"\nDB_PASSWORD=fake-value-one', "/p/app.ts"),
      `password: "${MASK_TEXT}"\nDB_PASSWORD=${MASK_TEXT}`,
    );
  });
});
