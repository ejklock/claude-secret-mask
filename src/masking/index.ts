import { maskEnvCommandOutput } from "./env-command.ts";
import {
  mapGrepRows,
  maskEnvFileGrep,
  maskEnvFileRead,
  MASK_TEXT,
  WITHHELD_TEXT,
} from "./env-file.ts";
import { maskKnownValues } from "./known-values.ts";
import { maskSecretAssignments } from "./secret-assignments.ts";
import { isRecord, mapStrings } from "./strings.ts";
import type { MappedStrings } from "./strings.ts";
import { maskTokenShapes } from "./token-shapes.ts";

export { isEnvFile, maskEnvFileGrep, maskEnvFileText, MASK_TEXT, WITHHELD_TEXT } from "./env-file.ts";
export type { MaskedText } from "./env-file.ts";

export type ToolCall = {
  readonly toolName: string;
  readonly toolInput: unknown;
  readonly toolResponse: unknown;
  /** The hook input's working directory, when it carries one. */
  readonly cwd?: string;
};

export type Replacement = { readonly output: unknown };

/**
 * A text rule rewrites one string; it never has to recognize a mask it already placed. `file`
 * is the file the text came from, undefined when it is not known (Bash output).
 */
export type TextRule = (text: string, file?: string) => string;

const TEXT_TOOLS: ReadonlySet<string> = new Set(["Read", "Bash", "Grep"]);

/**
 * Rules that read the text alone; over Grep content they run on the whole text. The known
 * values come first: a value can sit in a shape no other rule knows.
 */
function textOnlyRulesFor(knownValues: readonly string[]): readonly TextRule[] {
  return [(text) => maskKnownValues(text, knownValues).text, maskTokenShapes];
}

/** Rules that depend on the file; over Grep content they run on each row's line part. */
const fileRules: readonly TextRule[] = [maskSecretAssignments];

const NOTICES = new RegExp(
  `(${[MASK_TEXT, WITHHELD_TEXT].map((notice) => notice.replace(/[\][\\^$.*+?(){}|]/g, "\\$&")).join("|")})`,
);

/** Runs a rule over the text between notices, so a mask is never masked again. */
function outsideNotices(rule: TextRule): TextRule {
  return (text, file) =>
    text
      .split(NOTICES)
      .map((part, index) => (index % 2 === 1 ? part : rule(part, file)))
      .join("");
}

function applyRules(rules: readonly TextRule[], text: string, file: string | undefined): string {
  return rules.reduce((current, rule) => outsideNotices(rule)(current, file), text);
}

function maskText(
  textOnlyRules: readonly TextRule[],
  text: string,
  file: string | undefined,
): string {
  return applyRules(fileRules, applyRules(textOnlyRules, text, file), file);
}

function stringField(value: unknown, key: string): string | undefined {
  const field = isRecord(value) ? value[key] : undefined;
  return typeof field === "string" ? field : undefined;
}

/** Grep content is masked row by row with each row's file; every other string has no file. */
function maskGrepResult(
  textOnlyRules: readonly TextRule[],
  output: unknown,
  toolInput: unknown,
): MappedStrings {
  const content = isRecord(output) ? output["content"] : undefined;
  if (!isRecord(output) || output["mode"] !== "content" || typeof content !== "string") {
    return mapStrings(output, (text) => maskText(textOnlyRules, text, undefined));
  }
  const others = mapStrings({ ...output, content: "" }, (text) =>
    maskText(textOnlyRules, text, undefined),
  );
  const rows = mapGrepRows(
    applyRules(textOnlyRules, content, undefined),
    stringField(toolInput, "path"),
    (line, file) => applyRules(fileRules, line, file),
  );
  return {
    value: { ...(isRecord(others.value) ? others.value : output), content: rows },
    changed: others.changed || rows !== content,
  };
}

function maskTextResult(
  call: ToolCall,
  output: unknown,
  knownValues: readonly string[],
): MappedStrings {
  const textOnlyRules = textOnlyRulesFor(knownValues);
  if (call.toolName === "Grep") {
    return maskGrepResult(textOnlyRules, output, call.toolInput);
  }
  const file = call.toolName === "Read" ? stringField(call.toolInput, "file_path") : undefined;
  return mapStrings(output, (text) => maskText(textOnlyRules, text, file));
}

/**
 * Runs every applicable rule in order over the result: the env-file Read rule, the env-file
 * Grep rule, the env-file Bash command rule, then the text rules (the known values first) over
 * every string leaf. A result with nothing to hide gives
 * undefined. A withheld env-file Read is final: no later rule sees it.
 */
export function maskToolResult(
  call: ToolCall,
  knownValues: readonly string[] = [],
): Replacement | undefined {
  const read = maskEnvFileRead(call.toolName, call.toolInput, call.toolResponse);
  if (read?.withheld === true) {
    return { output: read.output };
  }
  let output = read === undefined ? call.toolResponse : read.output;
  let changed = read !== undefined;

  const grep = maskEnvFileGrep(call.toolName, call.toolInput, output);
  if (grep !== undefined) {
    output = grep;
    changed = true;
  }

  const command = call.toolName === "Bash" ? maskEnvCommandOutput(call.toolInput, output) : undefined;
  if (command !== undefined) {
    output = command;
    changed = true;
  }

  if (TEXT_TOOLS.has(call.toolName)) {
    const text = maskTextResult(call, output, knownValues);
    if (text.changed) {
      output = text.value;
      changed = true;
    }
  }
  return changed ? { output } : undefined;
}
