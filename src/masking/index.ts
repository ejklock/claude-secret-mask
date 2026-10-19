import { maskEnvFileRead } from "./env-file.ts";

export { isEnvFile, maskEnvFileText, MASK_TEXT, WITHHELD_TEXT } from "./env-file.ts";
export type { MaskedText } from "./env-file.ts";

export type ToolCall = {
  readonly toolName: string;
  readonly toolInput: unknown;
  readonly toolResponse: unknown;
};

export type Replacement = { readonly output: unknown };

/** A rule returns the replacement for a call it recognizes, or undefined to pass. */
export type MaskRule = (call: ToolCall) => Replacement | undefined;

const rules: readonly MaskRule[] = [
  (call) => maskEnvFileRead(call.toolName, call.toolInput, call.toolResponse),
];

/** The first rule that replaces the result wins; undefined leaves the original output. */
export function maskToolResult(call: ToolCall): Replacement | undefined {
  for (const rule of rules) {
    const replacement = rule(call);
    if (replacement !== undefined) {
      return replacement;
    }
  }
  return undefined;
}
