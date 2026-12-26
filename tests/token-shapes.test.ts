import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { describe, it } from "node:test";
import { maskToolResult, MASK_TEXT } from "../src/masking/index.ts";
import { maskTokenShapes } from "../src/masking/token-shapes.ts";

// Every fake token is assembled at run time so no source line is itself a token.
const alnum = (n: number): string => "aB3".repeat(Math.ceil(n / 3)).slice(0, n);
const upper = (n: number): string => "A1B2".repeat(Math.ceil(n / 4)).slice(0, n);
const jwt = (): string => ["ey" + "J" + alnum(12), "ey" + "J" + alnum(12), alnum(12)].join(".");
const pemBegin = (kind: string): string => "-----" + "BEGIN " + kind + " KEY" + "-----";
const pemEnd = (kind: string): string => "-----" + "END " + kind + " KEY" + "-----";

const masked: ReadonlyArray<readonly [string, string]> = [
  ["AWS access key id", "AK" + "IA" + upper(16)],
  ["AWS temporary key id", "AS" + "IA" + upper(16)],
  ["GitHub personal token", "gh" + "p_" + alnum(36)],
  ["GitHub oauth token", "gh" + "o_" + alnum(40)],
  ["GitHub fine-grained token", "github" + "_pat_" + alnum(20) + "_" + alnum(10)],
  ["GitLab token", "gl" + "pat-" + alnum(20)],
  ["Slack bot token", "xo" + "xb-" + "1234567890-abc"],
  ["Slack webhook", "https://hooks.slack" + ".com/services/T000/B000/" + alnum(24)],
  ["Stripe live key", "sk" + "_live_" + alnum(16)],
  ["Stripe restricted test key", "rk" + "_test_" + alnum(24)],
  ["Google key", "AI" + "za" + alnum(35)],
  ["Anthropic key", "sk" + "-ant-" + alnum(20)],
  ["OpenAI project key", "sk" + "-proj-" + alnum(20)],
  ["OpenAI legacy key", "sk" + "-" + alnum(40)],
  ["npm token", "npm" + "_" + alnum(36)],
  ["JWT", jwt()],
  ["private key block", `${pemBegin("RSA PRIVATE")}\n${alnum(64)}\n${pemEnd("RSA PRIVATE")}`],
];

const nearMiss: ReadonlyArray<readonly [string, string]> = [
  ["AWS id with 15 characters", "AK" + "IA" + upper(15)],
  ["GitHub token with 35 characters", "gh" + "p_" + alnum(35)],
  ["GitHub fine-grained token too short", "github" + "_pat_" + alnum(19)],
  ["GitLab token too short", "gl" + "pat-" + alnum(19)],
  ["Slack token too short", "xo" + "xb-" + "123456789"],
  ["Stripe key too short", "sk" + "_live_" + alnum(15)],
  ["Google key with 34 characters", "AI" + "za" + alnum(34)],
  ["Google key with 36 characters", "AI" + "za" + alnum(36)],
  ["Anthropic key too short", "sk" + "-ant-" + alnum(19)],
  ["library name that starts like a key", "sk-learn-is-a-library"],
  ["OpenAI legacy key too short", "sk" + "-" + alnum(39)],
  ["npm token with 35 characters", "npm" + "_" + alnum(35)],
  ["JWT with a short signature", ["ey" + "J" + alnum(12), "ey" + "J" + alnum(12), "abc"].join(".")],
  ["public key block", `${pemBegin("PUBLIC")}\n${alnum(64)}\n${pemEnd("PUBLIC")}`],
  ["certificate block", `${"-----" + "BEGIN CERTIFICATE" + "-----"}\n${alnum(64)}`],
  ["url without userinfo", "https://host/path"],
  ["the word Bearer in prose", "Authorization: Bearer"],
  ["short bearer value", "Authorization: Bearer abc"],
  ["token glued to an identifier", "my_" + "gh" + "p_" + alnum(36)],
  ["token glued to letters", "x" + "AK" + "IA" + upper(16)],
];

describe("maskTokenShapes", () => {
  for (const [title, token] of masked) {
    it(`masks ${title} and keeps the surrounding text`, () => {
      assert.equal(maskTokenShapes(`before ${token} after`), `before ${MASK_TEXT} after`);
    });
  }

  for (const [title, input] of nearMiss) {
    it(`leaves ${title}`, () => assert.equal(maskTokenShapes(input), input));
  }

  it("masks every occurrence in one string", () => {
    const one = "gh" + "p_" + alnum(36);
    assert.equal(maskTokenShapes(`${one} ${one}`), `${MASK_TEXT} ${MASK_TEXT}`);
  });

  it("masks only the password of a URL with credentials", () => {
    assert.equal(
      maskTokenShapes("postgres://app:fake-value-one@db:5432/x"),
      `postgres://app:${MASK_TEXT}@db:5432/x`,
    );
  });

  for (const scheme of ["Bearer", "Basic", "Token", "bearer"]) {
    it(`masks the value after ${scheme} in an Authorization header`, () => {
      assert.equal(
        maskTokenShapes(`authorization: ${scheme} abcdEFGH1234.-_~+/=`),
        `authorization: ${scheme} ${MASK_TEXT}`,
      );
    });
  }

  it("masks a private key block that has no END to the end of the string", () => {
    assert.equal(
      maskTokenShapes(`head\n${pemBegin("RSA PRIVATE")}\n${alnum(64)}`),
      `head\n${MASK_TEXT}`,
    );
  });

  it("masks two private key blocks separately and keeps the text between them", () => {
    const block = `${pemBegin("EC PRIVATE")}\n${alnum(32)}\n${pemEnd("EC PRIVATE")}`;
    assert.equal(maskTokenShapes(`${block}\nmiddle\n${block}`), `${MASK_TEXT}\nmiddle\n${MASK_TEXT}`);
  });
});

describe("hostile input", () => {
  const MIB = 1024 * 1024;
  const cases: ReadonlyArray<readonly [string, () => string]> = [
    ["a repeated", () => "a".repeat(MIB)],
    ["JWT prefix repeated", () => ("ey" + "J").repeat(MIB / 3)],
    ["AWS prefix repeated", () => ("AK" + "IA").repeat(MIB / 4)],
    ["unterminated private key block", () => `${pemBegin("RSA PRIVATE")}\n${alnum(MIB)}`],
    ["PASSWORD= repeated", () => "PASSWORD=".repeat(MIB / 9)],
    ["many grep rows", () => "x:1:TOKEN=fake-value-one\n".repeat(100_000)],
    ["URL scheme separator repeated", () => "a://a:".repeat(MIB / 6)],
    ["Authorization repeated", () => "Authorization: ".repeat(MIB / 15)],
    ["one-letter words after key repeated", () => `key=${"A_".repeat(19)}1\n`.repeat(2000)],
    ["quote after a secret name repeated", () => 'password: "'.repeat(MIB / 11)],
  ];
  for (const [title, build] of cases) {
    for (const toolName of ["Bash", "Grep"]) {
      it(`${toolName} result with ${title} is masked in under 500 ms`, (t) => {
        const input = build();
        const response =
          toolName === "Bash"
            ? { stdout: input, stderr: "" }
            : { mode: "content", content: input, numLines: 1 };
        const started = performance.now();
        const replacement = maskToolResult({ toolName, toolInput: {}, toolResponse: response });
        const elapsed = performance.now() - started;
        t.diagnostic(`${toolName} ${title}: ${elapsed.toFixed(1)} ms`);
        assert.ok(elapsed < 500, `${elapsed} ms`);
        if (title === "unterminated private key block") {
          assert.deepEqual(
            replacement?.output,
            toolName === "Bash"
              ? { stdout: MASK_TEXT, stderr: "" }
              : { mode: "content", content: MASK_TEXT, numLines: 1 },
          );
        }
      });
    }
  }
});
