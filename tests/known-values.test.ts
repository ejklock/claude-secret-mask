import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { after, before, describe, it } from "node:test";
import { MASK_TEXT, WITHHELD_TEXT } from "../src/masking/env-file.ts";
import {
  loadKnownValues,
  maskKnownValues,
  selectKnownValues,
} from "../src/masking/known-values.ts";

function selected(name: string, value: string): readonly string[] {
  return selectKnownValues([{ name, value }]);
}

describe("selection of known values", () => {
  const picked: ReadonlyArray<[string, string]> = [
    ["DB_PASSWORD", "abcdefgh"],
    ["API_TOKEN", "twenty-chars-fake-ok!"],
    ["APP_SIGNATURE", "aB3dE5fG7hJ9kL1m"],
    ["APP_FINGERPRINT", "aB3dE5fG7hJ9kL1m"],
    ["AWS_SECRET_ACCESS_KEY", "fake/secret/with/slash"],
    ["DB_PASSWORD", "/fake/path"],
    ["DB_PASSWORD", "has some space"],
  ];
  for (const [name, value] of picked) {
    it(`selects ${name}=${value}`, () => {
      assert.deepEqual(selected(name, value), [value]);
    });
  }

  const skipped: ReadonlyArray<[string, string]> = [
    ["DB_PASSWORD", "abcdefg"],
    ["APP_ENV", "production"],
    ["DB_HOST", "localhost"],
    ["APP_URL", "http://localhost:3000"],
    ["APP_ROOT", "/Users/Fake/Project42"],
    ["APP_ROOT", "./Fake/Project42/abcd"],
    ["APP_ROOT", "../Fake/Project42/abc"],
    ["APP_ROOT", "~/Fake/Project42/abcd"],
    ["DB_HOST", "db-host-01.internal"],
    ["APP_NOTE", "aB3dE5fG7hJ9kL1"],
    ["APP_NOTE", "aB3dE5 fG7hJ9kL1m"],
    ["APP_NOTE", "aB3dE5fG7hJ9kL1m://"],
    ["API_KEY", "$OTHER"],
    ["API_KEY", "${OTHER}"],
    ["API_KEY", "{{ vault }}"],
    ["PWD", "/some/where/long/enough"],
    ["OLDPWD", "abcdefghijkl"],
    ["DB_PASSWORD", "security"],
    ["DB_PASSWORD", "original value"],
    ["DB_PASSWORD", WITHHELD_TEXT.slice(3, 20)],
    ["DB_PASSWORD", `x${MASK_TEXT}`],
    ["DB_PASSWORD", WITHHELD_TEXT],
    ["DB_PASSWORD", ""],
  ];
  for (const [name, value] of skipped) {
    it(`skips ${name}=${value}`, () => {
      assert.deepEqual(selected(name, value), []);
    });
  }

  it("collapses duplicates and orders the longest first", () => {
    const values = selectKnownValues([
      { name: "A_PASSWORD", value: "abcdefgh" },
      { name: "B_TOKEN", value: "abcdefgh" },
      { name: "C_TOKEN", value: "abcdefghij" },
    ]);
    assert.deepEqual(values, ["abcdefghij", "abcdefgh"]);
  });
});

describe("masking known values", () => {
  it("replaces every occurrence", () => {
    const { text, changed } = maskKnownValues("a hunter22x b hunter22x", ["hunter22x"]);
    assert.equal(text, `a ${MASK_TEXT} b ${MASK_TEXT}`);
    assert.equal(changed, true);
  });

  it("matches a value with regex metacharacters literally", () => {
    const value = "a.b*c+(d)[e]$";
    const { text } = maskKnownValues(`x ${value} y aXbbc+(d)[e]$`, [value]);
    assert.equal(text, `x ${MASK_TEXT} y aXbbc+(d)[e]$`);
  });

  it("replaces the longer value first so no fragment survives", () => {
    const { text } = maskKnownValues("p=abcdefgh-tail", ["abcdefgh-tail", "abcdefgh"]);
    assert.equal(text, `p=${MASK_TEXT}`);
  });

  it("replaces a value glued inside a longer word", () => {
    const { text } = maskKnownValues("xxabcdefghyy", ["abcdefgh"]);
    assert.equal(text, `xx${MASK_TEXT}yy`);
  });

  it("changes nothing when masked again", () => {
    const once = maskKnownValues("v abcdefgh", ["abcdefgh"]).text;
    const twice = maskKnownValues(once, ["abcdefgh"]);
    assert.equal(twice.text, once);
    assert.equal(twice.changed, false);
  });

  it("reports unchanged with no values", () => {
    assert.deepEqual(maskKnownValues("abcdefgh", []), { text: "abcdefgh", changed: false });
  });

  it("reports unchanged when no value occurs", () => {
    assert.deepEqual(maskKnownValues("nothing here", ["abcdefgh"]), {
      text: "nothing here",
      changed: false,
    });
  });
});

describe("loading known values", () => {
  let root = "";
  let project = "";
  let counter = 0;
  const NO_ENV = {};
  before(() => {
    root = mkdtempSync(join(tmpdir(), "secret-mask-known-"));
  });
  after(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function freshProject(): string {
    counter += 1;
    project = join(root, `p${counter}`);
    mkdirSync(project);
    return project;
  }

  it("reads .env, .env.local and .env.example directly inside cwd only", () => {
    const dir = freshProject();
    writeFileSync(join(dir, ".env"), "DB_PASSWORD=fake-pass-one\n");
    writeFileSync(join(dir, ".env.local"), "API_TOKEN=fake-token-two\n");
    writeFileSync(join(dir, ".env.example"), "MAIL_SECRET=fake-secret-three\n");
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "sub", ".env"), "DB_PASSWORD=fake-nested-four\n");
    const values = loadKnownValues(dir, NO_ENV);
    assert.deepEqual([...values].sort(), ["fake-pass-one", "fake-secret-three", "fake-token-two"]);
  });

  it("skips a directory named .env", () => {
    const dir = freshProject();
    mkdirSync(join(dir, ".env"));
    assert.deepEqual(loadKnownValues(dir, NO_ENV), []);
  });

  it("skips an unreadable file", () => {
    const dir = freshProject();
    const file = join(dir, ".env");
    writeFileSync(file, "DB_PASSWORD=fake-unreadable\n");
    chmodSync(file, 0o000);
    try {
      assert.deepEqual(loadKnownValues(dir, NO_ENV), []);
    } finally {
      chmodSync(file, 0o600);
    }
  });

  it("follows a symlink named .env that points outside cwd", () => {
    const dir = freshProject();
    const target = join(root, `outside-${counter}.txt`);
    writeFileSync(target, "DB_PASSWORD=fake-linked-pass\n");
    symlinkSync(target, join(dir, ".env"));
    assert.deepEqual(loadKnownValues(dir, NO_ENV), ["fake-linked-pass"]);
  });

  it("skips a dangling symlink", () => {
    const dir = freshProject();
    symlinkSync(join(root, "missing-target"), join(dir, ".env"));
    assert.deepEqual(loadKnownValues(dir, NO_ENV), []);
  });

  it("reads the first MiB of a larger file", () => {
    const dir = freshProject();
    const head = "DB_PASSWORD=fake-head-pass\n";
    const padding = `# ${"x".repeat(78)}\n`.repeat(14000);
    writeFileSync(join(dir, ".env"), `${head}${padding}API_TOKEN=fake-after-limit\n`);
    assert.deepEqual(loadKnownValues(dir, NO_ENV), ["fake-head-pass"]);
  });

  for (const cwd of [undefined, "relative/dir", "/definitely/not/here"]) {
    it(`uses the environment alone for cwd ${String(cwd)}`, () => {
      assert.deepEqual(loadKnownValues(cwd, { SERVICE_TOKEN: "fake-env-token", HOME: "/h" }), [
        "fake-env-token",
      ]);
    });
  }

  it("uses the environment alone when cwd is a file", () => {
    const dir = freshProject();
    const file = join(dir, "plain.txt");
    writeFileSync(file, "x");
    assert.deepEqual(loadKnownValues(file, { SERVICE_TOKEN: "fake-env-token" }), [
      "fake-env-token",
    ]);
  });

  it("ignores an environment variable without a value", () => {
    assert.deepEqual(loadKnownValues(undefined, { SERVICE_TOKEN: undefined }), []);
  });

  it("yields a multi-line quoted value and each of its long lines", () => {
    const dir = freshProject();
    writeFileSync(
      join(dir, ".env"),
      'DB_PASSWORD="first-line-fake\nsecond-line-fake\nshort"\nAPP_ENV=production\n',
    );
    assert.deepEqual([...loadKnownValues(dir, NO_ENV)].sort(), [
      "first-line-fake",
      "first-line-fake\nsecond-line-fake\nshort",
      "second-line-fake",
    ]);
  });

  it("loads a malformed file without throwing", () => {
    const dir = freshProject();
    writeFileSync(join(dir, ".env"), 'DB_PASSWORD="never closed\n=\n\u0000garbage\n');
    assert.doesNotThrow(() => loadKnownValues(dir, NO_ENV));
  });

  it("loads 50 env files of 20 KiB in under 200 ms", (context) => {
    const dir = freshProject();
    const line = "SOME_SETTING=some-ordinary-value-here\n";
    for (let i = 0; i < 50; i++) {
      const text = `${line}API_TOKEN=fake-token-${i}-abcdef\n`.padEnd(20 * 1024, "# pad\n");
      writeFileSync(join(dir, `.env.f${i}`), text);
    }
    const start = performance.now();
    const values = loadKnownValues(dir, NO_ENV);
    const elapsed = performance.now() - start;
    context.diagnostic(`load 50 env files of 20 KiB: ${elapsed.toFixed(1)} ms`);
    assert.equal(values.length, 50);
    assert.ok(elapsed < 200, `took ${elapsed} ms`);
  });
});

describe("masking cost", () => {
  it("masks 200 values over 1 MiB in under 500 ms", (context) => {
    const values = Array.from({ length: 200 }, (_, i) => `fakevalue-${String(i).padStart(4, "0")}`);
    const filler = "plain filler words around fakevalue-0042 and more filler ".repeat(20000);
    const text = filler.slice(0, 1024 * 1024);
    const start = performance.now();
    const { changed } = maskKnownValues(text, values);
    const elapsed = performance.now() - start;
    context.diagnostic(`mask 200 values over 1 MiB: ${elapsed.toFixed(1)} ms`);
    assert.equal(changed, true);
    assert.ok(elapsed < 500, `took ${elapsed} ms`);
  });
});
