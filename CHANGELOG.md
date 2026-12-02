# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Unreleased

### Changed

- The hook runs a native Rust binary through `bin/secret-mask-shim`, which cuts each Read, Bash and Grep call's hook time from about 45 ms to about 16 ms with the same output. The shim downloads the binary of its pinned release once, checks its SHA-256, and answers with Node until the binary is in place, and whenever the binary refuses an event or fails.
- The hook runs a compiled `dist/hook.js` instead of `src/hook.ts`, which skips Node's type-stripping loader and cuts each Read, Bash and Grep call's hook time from about 95 ms to about 47 ms.

## 0.1.0 - 2026-10-19

First release.

### Added

- A PostToolUse hook that rewrites the result of Read, Bash and Grep through `updatedToolOutput`.
- Masking of every value in `.env`, `.env.example` and `.env.*` files, in a Read, in the rows of a Grep in content mode, and in the output of a Bash command that names such a file.
- Masking of well-known token shapes: AWS access key ids, GitHub, GitLab, Slack (and webhook URLs), Stripe, Google, Anthropic, OpenAI and npm tokens, JWTs, private key blocks, the password of a URL with credentials, and the value of an `Authorization` header.
- Masking of the literal value of a secret-named assignment (`NAME=value`, a quoted string after `:` or `=`, and a YAML `name: value` line outside code files).
- Masking of known values: secret values held by the env files directly inside the working directory and by secret-named environment variables of the hook process, wherever they appear in a result.
- A withheld notice in place of an env-file Read result whose content cannot be read.
- A marketplace manifest, so the repository installs with `/plugin marketplace add`.
- A smoke test that runs the real Claude Code and checks that no fake value reaches the stream or the session transcript.
