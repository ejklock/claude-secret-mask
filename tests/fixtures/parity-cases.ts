// Hook events for the parity test, drawn from the rule families of the unit tests plus the
// JavaScript edges a port can miss: UTF-16 lengths, the JavaScript whitespace and line
// terminator sets, number text and property order. Fake values only; tokens are assembled at
// run time so this file holds no literal token.

export type ParityCase = {
  readonly name: string;
  /** The raw stdin, or an event object whose `cwd` the test points at the case directory. */
  readonly input: string | Buffer | Record<string, unknown>;
  /** Files written into the case directory before the run. */
  readonly files?: Readonly<Record<string, string>>;
  /** Environment variables of the hook process, beside PATH. */
  readonly env?: Readonly<Record<string, string>>;
};

const rep = (text: string, count: number): string => text.repeat(count);

export const TOKENS: readonly string[] = [
  `AKIA${rep("Z7", 8)}`,
  `ghp_${rep("aB3", 12)}`,
  `github_pat_${rep("a_1", 8)}`,
  `glpat-${rep("x-Y_", 6)}`,
  `xoxb-${rep("1a-", 5)}`,
  `https://hooks.slack.com/services/${rep("T0/", 4)}abc`,
  `sk_live_${rep("Ab9", 6)}`,
  `rk_test_${rep("q", 16)}`,
  `AIza${rep("Sy_-", 8)}abc`,
  `AIza${rep("Sy_-", 8)}abcd`,
  `sk-ant-${rep("a1_", 8)}`,
  `sk-proj-${rep("Zz-", 8)}`,
  `sk-${rep("a1B2", 10)}`,
  `npm_${rep("n0", 18)}`,
  `eyJ${rep("hb", 6)}.eyJ${rep("zd", 6)}.${rep("s1-", 4)}`,
  `-----BEGIN RSA PRIVATE KEY-----\nMIIE${rep("q", 20)}\n-----END RSA PRIVATE KEY-----`,
  `-----BEGIN PRIVATE KEY-----\nunterminated ${rep("k", 10)}`,
  "postgres://admin:fake-pa55word@db.local:5432/app",
  "redis://:only-pass@cache",
  "Authorization: Bearer fake-bearer-token-123",
  "authorization='basic ZmFrZTpmYWtl'",
  'AUTHORIZATION"  =  TOKEN   fake.tok~en+/=',
  `Authorization: To${String.fromCharCode(0x212a)}en fake-kelvin-sign-1`,
  "Authorization: Bearer short",
];

export const ASSIGNMENTS: readonly string[] = [
  "DB_PASSWORD=fake-db-pass-7f3a",
  "password==starts-with-equals",
  "x.password=fake-dotted-1",
  "apiKey = \"fake api key\"",
  "my_token: 'fake single'",
  "secret: \"esc \\\" aped\"",
  "\"password\": \"fake-json-pass\",",
  "TOKEN=$OTHER_TOKEN",
  "token: {{ vault.token }}",
  "password: fake-yaml-pass # a comment",
  "  - token: fake-list-token",
  "password: string;",
  "password: str",
  "password: fake-cr-pass\r",
  "password: fake-cr-pass \r\rnext: x",
  "passwd: fake split",
  "credentials:\tfake-tab-cred   ",
  `${rep("n", 101)}_password=too-long-name`,
  `${rep("n", 99)}_key=just-fits-name`,
  "userPassword=fake-camel-1",
  "PWD=/home/someone",
  "salt=fake-salt-value",
  "monkey=not-a-secret-name",
  "keys: fake-keys-last-word",
];

export const ENV_LINES: readonly string[] = [
  "# settings",
  "DB_PASSWORD=fake-db-pass-7f3a",
  'API_KEY="fake-api-key-91bc" # trailing comment',
  "export TOKEN='fake single quoted'",
  'MULTI="first line',
  'second line"',
  "abc==",
  "EMPTY=",
  "URL=#not-a-comment",
  "HASH= #a-comment",
  "  SPACED  =  fake-spaced-value  # c",
  'OPEN="never closed',
  `${String.fromCharCode(0xfeff)}BOM_LIKE=fake-bom-value`,
  "NEL\u0085=fake-nel-value",
  "BROKEN LINE WITHOUT EQUALS",
  "SEP=fake separator",
  'QUOTED_TAIL="fake"trailing',
  "APP_NAME=fake-app",
];

export const PROSE: readonly string[] = [
  "plain text with nothing to hide",
  "a path /usr/local/bin and a url https://example.com/a?b=c",
  "unicode é ü 漢字 and an emoji 😀",
  "fake-known-value-4d2e8a1b",
  "Mixed16CharsValue9!",
  "abc😀def",
  "[MASKED by secret-mask: original value hidden for security] stays",
  "--",
];

const MASKISH = "[MASKED by secret-mask: original value hidden for security]";

function read(file: string, content: unknown, extra: Record<string, unknown> = {}) {
  const lines = typeof content === "string" ? content.split("\n").length : 0;
  return {
    tool_name: "Read",
    tool_input: { file_path: file },
    tool_response: {
      type: "text",
      file: { filePath: file, content, numLines: lines, startLine: 1, totalLines: lines },
      ...extra,
    },
  };
}

function bash(command: string, stdout: string, stderr = "") {
  return {
    tool_name: "Bash",
    tool_input: { command },
    tool_response: { stdout, stderr, interrupted: false, isImage: false },
  };
}

function grep(path: string | undefined, content: string, mode = "content") {
  return {
    tool_name: "Grep",
    tool_input: { pattern: "x", ...(path === undefined ? {} : { path }) },
    tool_response: { mode, numFiles: 1, filenames: [], content, numLines: content.split("\n").length },
  };
}

const CODE_TEXT = [
  "sorted(hits, key=lambda h: h[0])",
  "group_key=lambda: 0",
  "json.dumps(x, sort_keys=True, tls_key=tls_key, password=None)",
  "max(xs, key=len), sorted(d, key=itemgetter(1)), sorted(d, key=d.get)",
  '{"key":"section","keys":"two words","api_key":"section","password":"None"}',
  "key: section",
  "password: null",
  "password: section",
  "key=hunter2 password=password token=lambda KEY=section",
  `key=${rep("a", 15)} key=${rep("a", 16)}`,
  `key=${rep("abcdefg.", 4)}abcdefgh key=${rep("abcdefg.", 4)}abcdefghi`,
  "key=hunter&2x key=hunter|2x key=hunter<2x key=hunter{2x key=hunter`2x key=hunter;2x key=hunter,2x",
  "key=hunter'2x' key=hunter\"2x\" key=hunter)2x key=hunter)!2x key=hunter),.2x key=hunter\u00a02x key=hunter\u00852x",
  "key=len).a key=len):b key=len)==c key=len)!=d key=len)->e key=names[0] `key=len` key=len\t key=len\r",
  "key=hunter,:2x key=hunter;(2x key=hunter,.a2 key=hunter;==2 key=hunter'->2 `key=len`. key=len)->int key=len}:",
  "key='hunter'2x key='hunter''2x' key='hunter'\"$2x\" \"a key='section'\" key='home'/> key=\"section\".x",
  `key=A_B_C_D key=ABC_DEF key=len${rep(")", 16)} key=len${rep(")", 17)} key=A_B_1`,
  "key=abcd efgh ijkl mnop key=abcd-efgh-ijkl-mnop key=abcd efgh ijkl mnopq",
  "password=null&9 api_key=api_key tls_key=tls_key keys=names sort_keys=by_name",
  `key=hunter${rep(")", 50)}2x key=len${rep(")", 50)}`,
  "key='hunter'.9 key='hunter'/9 key='hunter':9 key='hunter',9 key='hunter')9 key='hunter'>9 key='hunter'`9 key='hunter'.x",
  "key=byId key=aName key=XkQzPwVbNm key=byNameAsc key=None else some more key=abcd else some more",
  "key=byFirstName key=getURL key=_x_ key=ação key=a\u2028b",
].join("\n");
const ENV_TEXT = ENV_LINES.join("\n");
const ALL_TEXT = [...TOKENS, ...ASSIGNMENTS, ...PROSE].join("\n");

export const CASES: readonly ParityCase[] = [
  { name: "Read of .env", input: read("/p/.env", ENV_TEXT) },
  { name: "Read of .env with CRLF", input: read("/p/.env.local", ENV_LINES.join("\r\n")) },
  { name: "Read of .env with nothing to hide", input: read("/p/.env.example", "# only a comment\n") },
  { name: "Read of .env with content undefined", input: read("/p/.env", undefined) },
  { name: "Read of .env with content a number", input: read("/p/.env", 42) },
  { name: "Read of .env with a null response", input: { tool_name: "Read", tool_input: { file_path: "/p/.env" }, tool_response: null } },
  { name: "Read of .env with no response", input: { tool_name: "Read", tool_input: { file_path: "/p/.env" } } },
  { name: "Read of .env with an array response", input: { tool_name: "Read", tool_input: { file_path: "/p/.env" }, tool_response: ["a", 1, { b: "c" }] } },
  { name: "Read of a text file", input: read("/p/notes.txt", ALL_TEXT) },
  { name: "Read of a code file", input: read("/p/src/app.ts", ASSIGNMENTS.join("\n")) },
  { name: "Read of a YAML file", input: read("/p/config.yaml", ASSIGNMENTS.join("\r\n")) },
  { name: "Read of a file named PY in caps", input: read("/p/x.PY", ASSIGNMENTS.join("\n")) },
  { name: "Bash naming an env file", input: bash("cat .env", ENV_TEXT, ENV_TEXT) },
  { name: "Bash naming a quoted env file", input: bash("cat \"./.env.local\"|grep x", ENV_TEXT) },
  { name: "Bash naming an env glob", input: bash("cat .env*", ENV_TEXT) },
  { name: "Bash with tokens", input: bash("echo", ALL_TEXT, TOKENS.join(" ")) },
  { name: "Bash with nothing to hide", input: bash("ls", "a\nb") },
  { name: "Bash with a mask already in place", input: bash("echo", `${MASKISH}password=x ${MASKISH}`) },
  { name: "Grep rows of env files", input: grep("/p", "/p/.env:1:DB_PASSWORD=fake-1\n/p/.env.local-2-TOKEN=fake-2\n--\n/p/a.txt:3:password=fake-3") },
  { name: "Grep of one env file", input: grep("/p/.env", "1:DB_PASSWORD=fake-1\n--\n2-API_KEY=fake-2\r\nnot numbered") },
  { name: "Grep of a directory without extension", input: grep("/p/dir", "dir/a.ts:4:password: string;\ndir/b.yml:5:password: fake-yaml\n7:token=fake-row") },
  { name: "Grep of a file with extension", input: grep("/p/a.yml", "3:password: fake-yaml\n4-x:1:token=y") },
  { name: "Grep in files mode", input: grep("/p", ALL_TEXT, "files_with_matches") },
  { name: "Grep with no path", input: grep(undefined, `x.yml:1:${ASSIGNMENTS.join("\nx.yml:1:")}`) },
  { name: "Grep row with a long path", input: grep("/p", `${"/d".repeat(2100)}/.env:1:A=fake-long-path`) },
  { name: "another tool", input: { tool_name: "Edit", tool_input: { file_path: "/p/.env" }, tool_response: ENV_TEXT } },
  {
    name: "known values from env files and the environment",
    input: bash("echo", "fake-known-value-4d2e8a1b and Mixed16CharsValue9! and fake-service-token-1 and abc😀def and multi-line-secret-a"),
    files: { ".env": 'KNOWN_TOKEN=fake-known-value-4d2e8a1b\nANY=Mixed16CharsValue9!\nU_SECRET=abc😀def\nM_KEY="multi-line-secret-a\nsecond-line-secret"', ".env.b": "ZZ_TOKEN=fake-known-value", "notenv": "X_TOKEN=fake-not-read-1" },
    env: { SERVICE_TOKEN: "fake-service-token-1", OLDPWD: "fake-oldpwd-value-1", PLAIN: "/a/path/value/long" },
  },
  {
    name: "a relative cwd reads no env file",
    input: { ...bash("echo", "fake-known-value-4d2e8a1b"), cwd: "relative/dir" },
    files: { ".env": "KNOWN_TOKEN=fake-known-value-4d2e8a1b" },
  },
  { name: "numbers and property order", input: { tool_name: "Bash", tool_input: { command: "x" }, tool_response: JSON.parse('{"z":1.50,"10":1e2,"2":-0,"a":[1e400,0.1],"stdout":"password=fake-num-1"}') } },
  { name: "control characters and separators", input: bash("echo", "a\u0001\b\f\t  password=fake-ctl-1\u007f") },
  { name: "Read of ordinary code", input: read("/p/x.py", CODE_TEXT) },
  { name: "Read of code in a text file", input: read("/p/notes.txt", CODE_TEXT) },
  { name: "Bash with ordinary code", input: bash("rg key", CODE_TEXT) },
  { name: "Grep rows of ordinary code", input: grep("/p", `x.py:1:${CODE_TEXT.split("\n").join("\nx.py:1:")}`) },
  {
    name: "a secret after a very long run of closing marks",
    input: bash("echo", `foo=abc${rep(")", 1_000_100)}x\npassword=hunter2-fake`),
  },
  ...[
    ["unquoted", `foo=${rep("a", 1_000_100)}\npassword=hunter2-fake`],
    ["secret", `password=${rep("a", 1_000_100)}\npassword=hunter2-fake`],
    ["quoted", `"content": "${rep("a", 1_000_100)}"\n"password": "hunter2-fake"`],
    ["unterminated quoted", `content="${rep("a", 1_000_100)}\n"password": "hunter2-fake"`],
    ["quoted key", `key="${rep("a", 1_000_100)}"\npassword=hunter2-fake`],
  ].map(([kind, text]) => ({ name: `a secret after a very long ${kind} value`, input: bash("echo", text ?? "") })),
  { name: "not JSON", input: "not json" },
  { name: "a JSON array", input: "[]" },
  { name: "JSON null", input: "null" },
  { name: "tool_name not a string", input: '{"tool_name":5}' },
  { name: "no tool_name", input: "{}" },
  { name: "empty stdin", input: "" },
  { name: "a byte order mark", input: `${String.fromCharCode(0xfeff)}{"tool_name":"Bash"}` },
  { name: "invalid UTF-8 bytes", input: Buffer.concat([Buffer.from('{"tool_name":"Bash","tool_input":{"command":"x"},"tool_response":{"stdout":"password=fake-'), Buffer.from([0xff, 0xc3]), Buffer.from('"}}')]) },
  { name: "a duplicate key", input: '{"tool_name":"Bash","tool_input":{"command":"x"},"tool_response":{"stdout":"a","stdout":"token=fake-dup-1","stderr":""}}' },
  { name: "whitespace around the event", input: ` \n${JSON.stringify(bash("x", "token=fake-ws-1"))}\r\n ` },
];
