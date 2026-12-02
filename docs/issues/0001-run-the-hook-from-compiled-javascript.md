---
type: Issue
title: Run the hook from compiled JavaScript
description: The hook runs a compiled dist/hook.js instead of src/hook.ts, which halves its start-up time.
status: closed
timestamp: 2026-12-02T14:07:17Z
---

## 0001. Run the hook from compiled JavaScript

The PostToolUse hook ran `node src/hook.ts`, and Node loads its type-stripping module for a `.ts` entry on every call. A CPU profile of one run put most of the time there (the amaro loader and its wasm), not in the masking. The hook now runs a compiled `dist/hook.js`.

### Scope

- `scripts/build.ts` builds `src/**/*.ts` into `dist/**/*.js` with Node's own `module.stripTypeScriptTypes`, then points relative `.ts` imports at `.js`. `npm run build` runs it.
- `dist/` is committed, because the plugin installs from git and runs no build step at install.
- `dist/hook.js` is the reference the Rust binary is held to, and the Node fallback of `bin/secret-mask-shim`, which `hooks/hooks.json` runs ([ADR 0001](../adr/0001-run-the-masking-rules-from-a-native-binary-behind-a-shim.md)).
- `tests/hook.test.ts` drives `dist/hook.js`; `tests/build.test.ts` fails when `dist/` differs from the build of `src/`.
- Kept: the masking rules and every hook output, byte for byte; the sources stay TypeScript, and the unit tests import them.

### Decision

The owner chose the build script with no dependency (2026-12-02). Options not taken:

| Option | Why not |
|---|---|
| `tsc` emit with the TypeScript devDependency | Same gain, but it needs `npm install` and a separate build tsconfig to make one file per source. |
| Keep running `.ts`, no build | No build to maintain, but the hook stays around 95 ms per Read, Bash and Grep call. |

### Acceptance

- A1 — The hook's stdout, stderr and exit code are unchanged: `node --test tests/hook.test.ts` passes against `dist/hook.js`, and the same six payloads give identical output from `src/hook.ts` and `dist/hook.js`.
- A2 — `node --test tests/build.test.ts` fails when `dist/` is stale or missing the entry file that `hooks.json` runs.
- A3 — The hook's time on a PostToolUse Bash event drops: 92-97 ms before, 43-51 ms after (mean of 20 runs, three rounds; bare `node` is 29 ms on the same host).
