# claude-secret-mask

A Claude Code plugin: a PostToolUse hook masks secret values in Read, Bash and Grep results through `updatedToolOutput`.

- Runtime: Node 26 runs the TypeScript sources directly (type stripping), with no build step and no runtime dependency.
- Tests: `node --test`. A `.env` fixture is written at test time into a temporary directory. The repository never holds a `.env` file, and the owner's profile denies creating one with the Write tool.
- Fixtures hold fake values only, never a real credential.
- The mask text is `[MASKED by secret-mask: original value hidden for security]`. The key name stays; only the value is hidden.
