# Agent Guide: ai-workspace

`ai-workspace` is an **Integrations** package of the IT Kamianets AI Framework (AI ITKP): file and command
tools confined to one folder, for coding agents.

- Framework docs: https://ai.itkamianets.com (architecture, security, all packages)

Status: 0.2.1. Seven tools (root optional: the per-call cwd from ai-core), tested on Windows against a temporary workspace.

## Source map

| File | What it holds |
|---|---|
| `src/tools.ts` | `workspaceTools`: files.list, files.read, files.search, files.write, files.edit, files.delete, shell.run. |
| `src/paths.ts` | `confine` (root and real-path checks), `globToRegExp`, `IGNORED` build folders. |

## Stack and commands

- Node.js 24 LTS, TypeScript 7, ESM only. Runtime dependency: `ai-core` (from `github:IT-Kamianets/ai-core`).
- `npm test` builds and runs `node --test` on `test/**/*.test.js`. CI runs it on every push to `master`.
- Do not publish, tag or create releases: the owner releases.

## Rules for this package

- Every path from the model goes through `confine`; never touch a path that did not.
- Only listing, reading and searching are `read`; anything that changes files is `write` or `delete`;
  commands are `execute`. Each changing tool has a `summary` the user sees before approving.
- Keep outputs bounded (`maxOutput`, result limits) so one call cannot flood the model's context.
- No domain logic here: project conventions belong in the agent's rules and skills.

## Next steps

- Use ripgrep for `files.search` when it is installed, for large repositories.
- A `files.patch` tool for multi-hunk edits, and `git` helpers if agents need more than `shell.run`.

## Writing and commits

- Never use the em dash in any text: code, comments, docs or commit messages.
- Commit messages carry no Co-Authored-By or other AI attribution.
- When the API or status changes, update the site catalog (https://github.com/IT-Kamianets/ai.itkamianets.com)
  and the package docs in webart-work.
