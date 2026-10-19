import { readFileSync } from "node:fs";
import { maskToolResult } from "./masking/index.ts";
import type { ToolCall } from "./masking/index.ts";

function parseToolCall(raw: string): ToolCall | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || !("tool_name" in parsed)) {
    return undefined;
  }
  const { tool_name: toolName } = parsed;
  if (typeof toolName !== "string") {
    return undefined;
  }
  return {
    toolName,
    toolInput: "tool_input" in parsed ? parsed.tool_input : undefined,
    toolResponse: "tool_response" in parsed ? parsed.tool_response : undefined,
  };
}

function main(): number {
  const call = parseToolCall(readFileSync(0, "utf8"));
  if (call === undefined) {
    process.stderr.write("secret-mask: hook input is not a JSON object with a string tool_name\n");
    return 2;
  }
  const replacement = maskToolResult(call);
  if (replacement !== undefined) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: replacement.output },
      }),
    );
  }
  return 0;
}

process.exitCode = main();
