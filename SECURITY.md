# Security policy

## Reporting a vulnerability

Report a vulnerability privately. Do not open a public issue.

Use GitHub private vulnerability reporting: open the Security tab of the
[repository](https://github.com/ejklock/claude-secret-mask/security), then choose "Report a vulnerability".

Include the Claude Code version, the tool (Read, Bash or Grep), and a fake value that shows the leak. Never send a real secret.

## What counts as a vulnerability

A secret that this plugin documents as covered reaches the model, the session transcript or the terminal. Examples:

- A value in a `.env`, `.env.example` or `.env.*` file read through Read or Grep, or printed by a Bash command that names the file.
- A value that matches one of the documented token shapes.
- A known value from a root env file or a secret-named environment variable.

A bypass of the withhold rule also counts: an env-file Read result that cannot be checked must be hidden, not passed on.

## Documented limits

These are not vulnerabilities. They are limits of the design, described in the [README](README.md).

- OpenTelemetry tool spans keep the original output.
- A user prompt is never rewritten.
- Other PostToolUse hooks see the original output.
- Only Read, Bash and Grep are covered. Edit, Write, MCP tools and WebFetch are not.
- A Grep or Read of an env file below the working directory is masked by name, but its values are not learned as known values.
- A secret with no covered name, shape or known value is not masked.

## Supported versions

Only the latest release receives fixes.
