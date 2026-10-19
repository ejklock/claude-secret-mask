# claude-secret-mask

A Claude Code plugin that masks secrets in tool results before the model reads them.

A PostToolUse hook rewrites the output of Read, Bash and Grep so that a secret value is replaced by an explicit notice, while the key name stays:

```
API_KEY=[MASKED by secret-mask: original value hidden for security]
```

The model sees the notice, so it knows the value was hidden on purpose and has no leak to warn about.

## What is masked

- Every value in a `.env`, `.env.example` or `.env.*` file.
- Well-known token shapes (cloud keys, VCS tokens, private key blocks, and similar).
- Values of secret-named environment variables.

## Where the mask applies

Measured on Claude Code 2.1.300, in [docs/research/2026-10-19-updated-tool-output-probe.md](docs/research/2026-10-19-updated-tool-output-probe.md):

| Surface | Sees the original? |
|---|---|
| The model's context | No |
| The session transcript (`.jsonl`) | No |
| The terminal render | No |
| OpenTelemetry tool spans (per the Claude Code docs) | Yes |
| Other PostToolUse hooks | Yes |
| What you type in a prompt | Yes; a hook cannot rewrite a prompt |

## Install and test

Load from a local path: `claude --plugin-dir /path/to/claude-secret-mask`.

Needs Node 22.18 or newer (`.nvmrc` pins 24); the sources run directly, with no build.

```
npm install
npm test            # node --test
npm run typecheck   # tsc --noEmit
bash scripts/smoke.sh   # real Claude Code run
```

## Status

Under development; not published.
