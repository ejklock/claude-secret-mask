# claude-secret-mask

A Claude Code plugin that masks secrets in tool results before the model reads them.

A PostToolUse hook rewrites the output of Read, Bash and Grep so that a secret value is replaced by an explicit notice, while the key name stays:

```
API_KEY=[MASKED by secret-mask: original value hidden for security]
```

The model sees the notice, so it knows the value was hidden on purpose and has no leak to warn about.

## What is masked

Rules run in order over the result of Read, Bash and Grep; every string in the result is checked.

- Every value in a `.env`, `.env.example` or `.env.*` file, in a Read and in the rows of a Grep in content mode. The file is judged by its path alone.
- Well-known token shapes anywhere in the text, replaced whole: AWS access key ids, GitHub, GitLab, Slack (and webhook URLs), Stripe, Google, Anthropic, OpenAI and npm tokens, JWTs, and private key blocks (a block with no end is masked to the end of the text). In a URL with credentials only the password is hidden, and in an `Authorization` header only the value after `Bearer`, `Basic` or `Token`. The shapes are a curated subset of the default rules of [gitleaks](https://github.com/gitleaks/gitleaks) (MIT).
- The literal value of a secret-named assignment, with the name and the operator kept. A name is secret-named when one of its words is `secret`, `token`, `password`, `pass`, `credential`, `apikey`, `dsn`, `salt` and similar, or its last word is `key`. It covers `NAME=value`, a quoted string after `:` or `=` (JSON, YAML, code) and a YAML `name: value` line (skipped in source-code files and for type names or values ending in `;` or `,`). Empty values and references such as `$NAME` are left alone.

- Known values: a secret value that a root `.env` file or the hook's own environment holds, wherever it appears in a result, replaced literally and longest first. The files are every env file directly inside the working directory of the hook input (one level only, first 1 MiB of each). A value is selected when its name is secret-named and it has 8 or more characters, or, under any name, when it has 16 or more characters, no whitespace, no `://`, no leading `/`, `./`, `../` or `~/`, and mixes at least 3 of lowercase, uppercase, digit and other (other counts only characters outside `: / . - _ @`). References (`$NAME`, `{{ ... }}`), `PWD`, `OLDPWD`, and text inside the mask notices are never selected. Short ordinary values such as `production` or `localhost` stay visible in other files, because masking them everywhere would hide ordinary words; an env file is already masked whole.
- A Bash command that names an env file (a word, split on whitespace and `; & | < > ( )` with quotes removed, whose basename is `.env` or starts with `.env.`) has its stdout and stderr masked like a Read of that file, every key included.

A mask already in the text is never masked again, and a result with nothing to hide is left untouched.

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
