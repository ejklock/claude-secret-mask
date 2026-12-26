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

We will run the masking rules from a Rust binary, `secret-mask hook` (crates `secret-mask-core` and `secret-mask`), behind `bin/secret-mask-shim`, which `hooks/hooks.json` runs. The shim pins one version and runs that version's binary from `${XDG_DATA_HOME:-~/.local/share}/secret-mask/<version>/`.

The shim reads the event once and holds the binary's answer until the binary exits. When the binary exits non-zero or crashes, or is not installed, `dist/hook.js` on Node answers the same event. When the binary is missing, the shim also installs the pinned GitHub release in the background. The install uses `curl`, and the binary must match its `.sha256` sidecar and report the pinned version. An empty answer with exit 0 is the binary's "nothing to hide" and is kept, so Node does not start on the common path. The TypeScript sources stay the reference: `tests/parity.test.ts` requires the binary and `dist/hook.js` to give identical stdout, stderr and exit status.

Options not taken:

| Option | Why not |
|---|---|
| Bundle the JavaScript into one file | Saves the module loading, not the Node start, which is most of the 45 ms. |
| Run the hook with Bun | Starts faster than Node, but every user would need Bun, and it is still a runtime start per call. |
| Stay on Node at about 45 ms | No second implementation to keep in step, but every Read, Bash and Grep call keeps waiting about 45 ms. |
| Shim `exec`s the binary with no fallback | About 6 ms faster under load, but an event the binary refuses or a crash reaches the model unmasked. |

## Consequences

- A hook call drops from about 45 ms on Node to about 16 ms (bash, `cat`, the shim and the binary, on a loaded host where the shim without the fallback took about 11 ms).
- Every rule now has two implementations. A rule change edits `src/` and `crates/secret-mask-core/`; `tests/parity.test.ts` fails until both agree, and `tests/build.test.ts` until `dist/` is rebuilt.
- A release must publish the binaries of the version the shim pins: `.github/workflows/release.yml` builds three targets, and `scripts/check-version.sh` refuses a tag that differs from the version in Cargo.toml, the plugin manifest, package.json or the shim.
- A machine with no binary for its platform, or that cannot download it, keeps masking through Node at the old speed. The shim never blocks or waits on a download, because a PostToolUse hook that fails or times out lets the unmasked result through.
- The binary reads what Node refuses or cannot reach. It reads a lone UTF-16 surrogate escape as U+FFFD, so a masked answer for such an event prints U+FFFD where Node prints the escape. It reads an event of any nesting depth on a 256 MiB stack; it was checked at 100,000 levels, where Node already fails at 5,000.
- Remaining gap: an event deep enough to overflow the binary's stack (1,000,000 levels was checked) also overflows Node, and the result passes unmasked. Claude Code builds the `tool_response` structure, and file and command content arrives inside its strings, so that depth is not reachable from content (an inference).
- Remaining gap: the binary exits with an error when its regex engine gives up on a text, and Node answers. A line that also exhausts Node, from about 8.4 million characters in one quoted string, passes unmasked. Read, Bash and Grep are not expected to return a line that long (an inference).
- Known difference from the JavaScript, outside the parity corpus: a character outside the Basic Multilingual Plane counts as one in the bounded user and password lengths of the URL rule, where JavaScript counts two.

## Verification

- `node --test tests/parity.test.ts`: the binary and `dist/hook.js` agree on the curated cases and on 200 random events.
- `node --test tests/shim.test.ts`: the hooks.json command runs the pinned binary, falls back to Node when the binary is missing, refuses an event or crashes, masks a lone-surrogate and a 200-deep event, and installs only a verified binary.
- The fitness function for the latency is the timing in the commit that introduced this record; no suite test asserts wall time, because it is unstable on a shared host.
