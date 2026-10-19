# Does PostToolUse updatedToolOutput hide a value from the model, the transcript and the terminal?

Date: 2026-10-19. Claude Code 2.1.300 on macOS. Confidence: high for Read, Bash and Grep.

## Question

A PostToolUse hook can return `hookSpecificOutput.updatedToolOutput`. The documentation says it replaces what Claude sees ([hooks reference, PostToolUse decision control](https://code.claude.com/docs/en/hooks)). It does not say what the session transcript stores or what the terminal renders.

## Method

A probe plugin, loaded with `--plugin-dir`, ran a PostToolUse hook on Read and Bash. The hook returned a deep copy of `tool_response` in which every fake probe value was replaced by the mask text. A fake fixture was read with Read and with `cat` through Bash, three ways:

1. Headless: `claude -p --output-format stream-json`. Checked the model's answer and the tool results in the stream.
2. Interactive: the TUI ran in an isolated tmux server. `tmux capture-pane` took the normal view and the ctrl+o view.
3. Control: the same Bash read, without the plugin.

After each run, the session `.jsonl` was searched for the fake value.

## Findings

| Surface | With the hook | Control without the hook |
|---|---|---|
| Model's answer and tool results in stream-json | Mask only | — |
| Session `.jsonl` | 0 originals, 14 masks | 4 originals, 0 masks |
| TUI, Bash output (normal and ctrl+o views) | Mask only | — |
| TUI, Read output | Not rendered; only "Read N lines" | — |

- The replacement must match the built-in tool's output shape; a value that does not match is ignored (documented). A deep copy of `tool_response` that rewrites only strings was accepted for both tools.
- Read's `tool_response` shape: `{type: "text", file: {filePath, content, numLines, startLine, totalLines}}`.
- Bash's `tool_response` shape: `{stdout, stderr, interrupted, isImage, noOutputExpected}`.
- Grep's `tool_response` shape depends on `output_mode`:
  - `content`: `{mode, numFiles, filenames, content, numLines, totalLines}`. `content` holds `N:line` rows when one file is searched, or `path:N:line` rows across files.
  - `files_with_matches`: `{mode, filenames, numFiles, totalFiles}`.
  - `count`: `{mode, numFiles, filenames, content, numMatches}`. `content` holds `path:count`.
- A Grep run in all three modes, with the same deep-copy hook, stored 0 originals and 11 masks in the session `.jsonl`.

## Limits

- OpenTelemetry tool spans keep the original (documented).
- Other PostToolUse hooks receive the original `tool_response` (inference from the hook input contract; not probed).
- A user prompt cannot be rewritten by a hook (documented).
- Consequence: no transcript scrub at SessionEnd is needed for tool results.
