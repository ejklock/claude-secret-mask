import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { maskEnvCommandOutput } from "../src/masking/env-command.ts";
import { MASK_TEXT } from "../src/masking/env-file.ts";

const STDOUT = "APP_NAME=fake-app-name\nPORT=3000\n";
const response = { stdout: STDOUT, stderr: "OTHER=fake-err\n", interrupted: false };

function mask(command: unknown, toolResponse: unknown = response): unknown {
  return maskEnvCommandOutput({ command }, toolResponse);
}

describe("a command that names an env file", () => {
  const named = [
    "cat .env",
    "cat ./config/.env.production",
    "head -n 5 .env.local",
    "grep KEY .env",
    'cat ".env"',
    "cat '.env.example'",
    "(cd app && cat .env)",
    "cat .env|sort",
    "less <.env",
    "cat a.txt;cat .env",
  ];
  for (const command of named) {
    it(`masks the output of: ${command}`, () => {
      assert.deepEqual(mask(command), {
        stdout: `APP_NAME=${MASK_TEXT}\nPORT=${MASK_TEXT}\n`,
        stderr: `OTHER=${MASK_TEXT}\n`,
        interrupted: false,
      });
    });
  }
});

describe("a command that does not name an env file", () => {
  const others = ["cat .envrc", "cat notes.txt", "cat app.env", "cat env.ts", "ls", "echo env"];
  for (const command of others) {
    it(`leaves the output of: ${command}`, () => {
      assert.equal(mask(command), undefined);
    });
  }

  it("leaves a command that is not a string", () => {
    assert.equal(mask(42), undefined);
    assert.equal(maskEnvCommandOutput(undefined, response), undefined);
  });
});

describe("the masked response", () => {
  it("returns undefined when the output holds nothing to hide", () => {
    assert.equal(mask("cat .env", { stdout: "# only a comment\n", stderr: "" }), undefined);
  });

  it("keeps a field that is not a string", () => {
    assert.deepEqual(mask("cat .env", { stdout: "A=b\n", stderr: 5, code: 0 }), {
      stdout: `A=${MASK_TEXT}\n`,
      stderr: 5,
      code: 0,
    });
  });

  it("returns undefined when the response is not an object", () => {
    assert.equal(mask("cat .env", "A=b"), undefined);
  });
});
