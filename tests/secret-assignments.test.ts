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

describe("maskSecretAssignments over ordinary code", () => {
  const visible = [
    "for s in sorted(hits, key=lambda h: h[0]):",
    "group_key=lambda: 0",
    "json.dumps(x, sort_keys=True)",
    "json.dumps(x, sort_keys=sort_keys)",
    "connect(password=None, token=null)",
    "f(password=False, secret=true, token=false, salt=nil, pwd_hash_key=undefined)",
    "sort_keys=by_name",
    "keys=names",
    "`key=len`, then",
    "max(xs, key=len).name",
    "Use `key=len`.",
    "def f(password=None)->int:",
    "\"SELECT 1 WHERE key='section'\"",
    '{"key":"section","n":1}',
    "<li key='home'/>",
    '<li key="home">Home</li>',
    "f(key='section', n=1)",
    "f(key='section')[0]",
    "f(key=None else some more)",
    "if max(xs, key=len)==x:",
    "max(xs, key=names[0])",
    "max(\n  xs,\n  key=len,\n)",
    `key=${"A".repeat(15)}`,
    "password: null",
    "max(xs, key=len)",
    "sorted(d, key=d.get)",
    "sorted(d, key=itemgetter(1))",
    "sorted(d, key=_by_name)",
    "sorted(d, key=byFirstName)",
    '{"key":"section"}',
    "<li key='home-page'>",
    "key: section",
    `key=${"a".repeat(15)}`,
    `key=${"abcdefg.".repeat(4)}abcdefgh`,
  ];
  for (const input of visible) {
    for (const file of [undefined, "/p/x.py"]) {
      it(`leaves ${input} from ${file ?? "an unknown file"}`, () =>
        assert.equal(maskSecretAssignments(input, file), input));
    }
  }

  const hidden: ReadonlyArray<readonly [string, string]> = [
    ["key=", "hunter2"],
    ["key=", "a8F3k9"],
    ["key=", "a".repeat(16)],
    ["key=", "A".repeat(16)],
    ["key=", "abcd-efgh-ijkl-mnop"],
    ["key=", "ABCD-EFGH-IJKL-MNOP"],
    ["key=", "XkQzPwVbNm"],
    ["key=", "aName"],
    ["key=", "byId"],
    ["api_key=", "api_key"],
    ["tls_key=", "tls_key"],
    ["key=", `${"abcdefg.".repeat(4)}abcdefghi`],
    ["key=", "ação"],
    ["sort_keys=", "fake-value-1"],
    ["password=", "password"],
    ["password=", "section"],
    ["token=", "lambda"],
    ["api_key=", "section"],
    ["STRIPE_KEY=", "section"],
    ["KEY=", "section"],
    ["self.key=", "section"],
    ["key: ", "hunter2"],
    ["password: ", "section"],
  ];
  for (const [name, value] of hidden) {
    it(`masks ${value} under ${name}`, () =>
      assert.equal(maskSecretAssignments(name + value), name + MASK_TEXT));
  }

  const cutShort: ReadonlyArray<readonly [string, string, string]> = [
    ["key=", "hunter", "&2x9Q"],
    ["key=", "hunter", "|2x9Q"],
    ["key=", "hunter", "<2x9Q"],
    ["key=", "hunter", "{2x9Q"],
    ["key=", "hunter", "`2x9Q"],
    ["key=", "hunter", ";9fj2"],
    ["key=", "hunter", ",9fj2"],
    ["key=", "hunter", "'9f2k'"],
    ["key=", "hunter", '"9f2k"'],
    ["key=", "hunter", ")9fj2"],
    ["key=", "hunter", ")!9fj2"],
    ["key=", "hunter", "),.9fj2"],
    ["key=", "hunter", "\u00a09fj2"],
    ["key=", "hunter", ",:9fj2"],
    ["key=", "hunter", ";(9fj2"],
    ["key=", "hunter", ",.a9f"],
    ["key=", "hunter", ";==9f"],
    ["key=", "hunter", "'->9f"],
    ["key=", "hunter", `${")".repeat(17)} `],
    ["key=", "abcd", " efgh ijkl mnop"],
    ["password=", "null", "&9Zk2"],
    ["secret=", "true", "|x9Z"],
    ["sort_keys=", "True", ",9Zk2"],
  ];
  for (const [name, value, rest] of cutShort) {
    it(`masks ${value} under ${name} before ${JSON.stringify(rest)}`, () =>
      assert.equal(maskSecretAssignments(name + value + rest), name + MASK_TEXT + rest));
  }

  for (const rest of [".9fj2", "/9fj2", ":9fj2", ",9fj2", ")9fj2", "`9fj2", "9fj2", "'9fj2'", '"$2x9"', "&9fj2", "!9fj2", "\u00a09fj2"]) {
    it(`masks a quoted word before ${JSON.stringify(rest)}`, () =>
      assert.equal(maskSecretAssignments(`key='hunter'${rest}`), `key='${MASK_TEXT}'${rest}`));
  }

  const hiddenQuoted: ReadonlyArray<readonly [string, string]> = [
    ["key", "two words"],
    ["key", "hunter2"],
    ["key", "abcd-efgh-ijkl-mnop"],
    ["key", "section\\n"],
    ["password", "None"],
    ["password", "section"],
    ["api_key", "api_key"],
  ];
  for (const [name, value] of hiddenQuoted) {
    it(`masks the quoted ${value} under ${name}`, () =>
      assert.equal(
        maskSecretAssignments(`{"${name}": "${value}"}`),
        `{"${name}": "${MASK_TEXT}"}`,
      ));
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
