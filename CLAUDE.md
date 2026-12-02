# claude-secret-mask

A Claude Code plugin: a PostToolUse hook masks secret values in Read, Bash and Grep results through `updatedToolOutput`.

- Runtime: `hooks/hooks.json` runs `bin/secret-mask-shim`. It runs the Rust binary `secret-mask hook` of the version it pins (`crates/`, a Cargo workspace), and falls back to `dist/hook.js` on Node when that binary is not installed (ADR 0001).
- Two implementations of every rule: the TypeScript in `src/` is the reference, and `crates/secret-mask-core/` is its port. A rule change edits both. `tests/parity.test.ts` runs `dist/hook.js` and `target/release/secret-mask` on the same events and requires identical stdout, stderr and exit status.
- Build: `npm run build` (`scripts/build.ts`, Node's own type stripping) builds `dist/` from `src/`; run it after every edit under `src/` and commit `dist/` with the source (`tests/build.test.ts` fails when `dist/` is stale). `cargo build --release -j 2` builds the binary that the parity and shim tests run. Tests and scripts run the TypeScript directly on Node 26.
- Version: one version in Cargo.toml `[workspace.package]`, `package.json`, `.claude-plugin/plugin.json` and the shim's `SECRET_MASK_VERSION`. `scripts/check-version.sh vX.Y.Z` checks all four; a tag runs `.github/workflows/release.yml`, which publishes the binaries the shim downloads.
- Tests: `node --test`, after `cargo build --release`; `cargo test`, `cargo clippy --all-targets -- -D warnings` and `cargo fmt --check` for the crates. A `.env` fixture is written at test time into a temporary directory. The repository never holds a `.env` file, and the owner's profile denies creating one with the Write tool.
- Fixtures hold fake values only, never a real credential.
- The mask text is `[MASKED by secret-mask: original value hidden for security]`. The key name stays; only the value is hidden.
