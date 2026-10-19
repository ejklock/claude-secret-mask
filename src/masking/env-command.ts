import { isEnvFile, maskEnvFileText } from "./env-file.ts";
import { isRecord } from "./strings.ts";

const SHELL_SEPARATORS = /[\s;&|<>()]+/;

function unquote(word: string): string {
  return word.replace(/^["']+|["']+$/g, "");
}

/**
 * True when a word of the command, split on whitespace and the shell operators and stripped of
 * its quotes, has an env file basename. A word glued to an assignment or a glob is not read.
 */
function namesEnvFile(command: unknown): boolean {
  return (
    typeof command === "string" &&
    command
      .split(SHELL_SEPARATORS)
      .map(unquote)
      .some((word) => word !== "" && isEnvFile(word))
  );
}

/**
 * The Bash result with stdout and stderr masked as an env file, every key included, when the
 * command names an env file; every other field is kept. Undefined when the command names no
 * env file or the output holds nothing to hide.
 */
export function maskEnvCommandOutput(toolInput: unknown, toolResponse: unknown): unknown {
  const command = isRecord(toolInput) ? toolInput["command"] : undefined;
  if (!namesEnvFile(command) || !isRecord(toolResponse)) {
    return undefined;
  }
  let changed = false;
  const output: Record<string, unknown> = { ...toolResponse };
  for (const field of ["stdout", "stderr"]) {
    const text = output[field];
    if (typeof text === "string") {
      const masked = maskEnvFileText(text);
      output[field] = masked.text;
      changed ||= masked.changed;
    }
  }
  return changed ? output : undefined;
}
