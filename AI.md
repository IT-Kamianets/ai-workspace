# AI usage guide for @wawjs/ai-workspace

Context for Codex, Claude Code, Cursor and other coding agents in a project that depends on `@wawjs/ai-workspace`.

## What it is

Tools for coding agents of the IT Kamianets AI Framework, built with `defineTool` of `@wawjs/ai-core`: list, read,
search, write, edit and delete files, and run commands, all confined to one folder. Node.js 24, ESM.

## Agent instructions

Copy these notes into the project's `AGENTS.md` or `CLAUDE.md`:

```md
- This project gives agents file and shell tools with `workspaceTools(options)` from `@wawjs/ai-workspace`; pass
  the result as `tools` to `createAgent` of `@wawjs/ai-core`.
- Options: `root` (omit it to let each call use the folder the agent gives it: the session's project folder, else
  the agent's `cwd`), `readOnly` (only the read tools), `commands: false` (no `shell.run`), `shell`,
  `commandTimeoutSec` (default 120), `maxOutput` (default 30000 characters), `env` (extra environment for
  commands; secrets set here reach commands, never the model).
- Tools: `files.list`, `files.read`, `files.search` (read), `files.write`, `files.edit` (write), `files.delete`
  (delete), `shell.run` (execute). Anything that is not `read` needs the user's approval; do not auto-approve it.
- Every path goes through `confine(root, path)`. When you add a tool that touches files, resolve its paths with
  `confine`; never use a path from the model directly.
- Keep tool output bounded (`maxOutput`, result limits).
- No project conventions here: they belong in the agent's rules and skills.
```

## Public API

- `workspaceTools(options: WorkspaceOptions): Tool[]`.
- `confine(root, path)`: returns `{ absolute, relative }` or throws when the path is outside the root, also
  through links, junctions and links whose target does not exist yet.
- `globToRegExp(glob)`: `*.ts`, `src/**/*.json`, `*.{ts,json}` as a regular expression over a `/` path.
- `IGNORED`: build folders (`node_modules`, `.git`, `dist`, `build`, `Library`, ...) that `files.list` shows but
  does not walk into.
- `packageName`.

## Traps

- `files.edit` needs text that is unique in the file, or `replaceAll`; it keeps Windows line endings.
- `files.read` refuses binaries and files over 20 MB and pages long files with `offset` and `limit`.
- `files.delete` removes a file or an empty folder only.
- `shell.run` stops at the timeout and when the turn is cancelled; commands run with the user's rights on the host.
- Without `root` the folder comes from the agent's per-call `cwd`, so one tool set serves every project; with
  `root` it is fixed.

## Boundaries

- The agent loop, providers and `defineTool` are `@wawjs/ai-core`.
- Coding agents such as wawCode (`@wawjs/waw-code`) are built on this package.
