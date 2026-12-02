---
type: ADR
title: Run the masking rules from a native binary behind a shim
description: The hook runs a Rust binary through bin/secret-mask-shim, with dist/hook.js on Node as the fallback, so a call costs under 10 ms.
owner: Evaldo Klock
status: Accepted
timestamp: 2026-12-02T14:29:04Z
---

# 0001. Run the masking rules from a native binary behind a shim

## Context

The hook runs on every Read, Bash and Grep call, and Claude Code waits for it before the model sees the result. After [issue 0001](../issues/0001-run-the-hook-from-compiled-javascript.md) the hook ran compiled JavaScript, and a call still cost about 45 ms. Nearly all of it was Node starting (about 28 ms bare on the same host); the masking itself was about 4 ms. A native binary starts in a few milliseconds.

The rules depend on JavaScript regex and string semantics: lookbehind and lookahead, the JavaScript `\s` set and line terminators, `.length` in UTF-16 units, and `JSON.stringify` key order and number text. A port has to reproduce each of them to give the same bytes.

## Decision

We will run the masking rules from a Rust binary, `secret-mask hook` (crates `secret-mask-core` and `secret-mask`), behind `bin/secret-mask-shim`, which `hooks/hooks.json` runs. The shim pins one version. It runs that version's binary from `${XDG_DATA_HOME:-~/.local/share}/secret-mask/<version>/`. When the binary is missing, the shim answers with `dist/hook.js` on Node and installs the pinned GitHub release in the background. The install uses `curl`, and the binary must match its `.sha256` sidecar and report the pinned version. The TypeScript sources stay the reference: `tests/parity.test.ts` requires the binary and `dist/hook.js` to give identical stdout, stderr and exit status.

Options not taken:

| Option | Why not |
|---|---|
| Bundle the JavaScript into one file | Saves the module loading, not the Node start, which is most of the 45 ms. |
| Run the hook with Bun | Starts faster than Node, but every user would need Bun, and it is still a runtime start per call. |
| Stay on Node at about 45 ms | No second implementation to keep in step, but every Read, Bash and Grep call keeps waiting about 45 ms. |

## Consequences

- A hook call drops from about 45 ms to under 10 ms (bash, the shim and the binary).
- Every rule now has two implementations. A rule change edits `src/` and `crates/secret-mask-core/`; `tests/parity.test.ts` fails until both agree, and `tests/build.test.ts` until `dist/` is rebuilt.
- A release must publish the binaries of the version the shim pins: `.github/workflows/release.yml` builds three targets, and `scripts/check-version.sh` refuses a tag that differs from the version in Cargo.toml, the plugin manifest, package.json or the shim.
- A machine with no binary for its platform, or that cannot download it, keeps masking through Node at the old speed. The shim never blocks or waits on a download, because a PostToolUse hook that fails or times out lets the unmasked result through.
- Known differences from the JavaScript, outside the parity corpus: an event nested deeper than 128 levels, or holding a lone UTF-16 surrogate escape, is refused with exit 2 (Node reads it); a character outside the Basic Multilingual Plane counts as one in the bounded user and password lengths of the URL rule, where JavaScript counts two.

## Verification

- `node --test tests/parity.test.ts`: the binary and `dist/hook.js` agree on the curated cases and on 200 random events.
- `node --test tests/shim.test.ts`: the hooks.json command runs the pinned binary, falls back to Node, and installs only a verified binary.
- The fitness function for the latency is the timing in the commit that introduced this record; no suite test asserts wall time, because it is unstable on a shared host.
