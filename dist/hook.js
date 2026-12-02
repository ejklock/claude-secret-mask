import { readFileSync } from "node:fs";
import { maskToolResult } from "./masking/index.js";
import { loadKnownValues } from "./masking/known-values.js";
                                                   

function stringProperty(value        , key        )                     {
  const field          = Reflect.get(value, key);
  return typeof field === "string" ? field : undefined;
}

function parseToolCall(raw        )                       {
  let parsed         ;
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
  const cwd = stringProperty(parsed, "cwd");
  return {
    toolName,
    toolInput: "tool_input" in parsed ? parsed.tool_input : undefined,
    toolResponse: "tool_response" in parsed ? parsed.tool_response : undefined,
    ...(cwd === undefined ? {} : { cwd }),
  };
}

function main()         {
  const call = parseToolCall(readFileSync(0, "utf8"));
  if (call === undefined) {
    process.stderr.write("secret-mask: hook input is not a JSON object with a string tool_name\n");
    return 2;
  }
  const replacement = maskToolResult(call, loadKnownValues(call.cwd, process.env));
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
