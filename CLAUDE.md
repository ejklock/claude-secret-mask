# claude-secret-mask

A Claude Code plugin: a PostToolUse hook masks secret values in Read, Bash and Grep results through `updatedToolOutput`.

- Runtime: the hook runs the committed JavaScript in `dist/`, with no runtime dependency. `npm run build` (`scripts/build.ts`, Node's own type stripping) builds it from `src/`; run it after every edit under `src/` and commit `dist/` with the source. `tests/build.test.ts` fails when `dist/` is stale. Tests and scripts run the TypeScript directly on Node 26.
- Tests: `node --test`. A `.env` fixture is written at test time into a temporary directory. The repository never holds a `.env` file, and the owner's profile denies creating one with the Write tool.
- Fixtures hold fake values only, never a real credential.
- The mask text is `[MASKED by secret-mask: original value hidden for security]`. The key name stays; only the value is hidden.
