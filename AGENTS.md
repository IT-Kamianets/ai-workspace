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

- Node.js 24 LTS, TypeScript 7, ESM only. Runtime dependency: `@wawjs/ai-core`.
- `npm test` builds and runs `node --test` on `test/**/*.test.js`. CI runs it on every push to `master`.
- Published to npm only from the release pull request (see "Pull requests and releases"); agents never publish or tag.

## Rules for this package

- Every path from the model goes through `confine`; never touch a path that did not.
- Only listing, reading and searching are `read`; anything that changes files is `write` or `delete`;
  commands are `execute`. Each changing tool has a `summary` the user sees before approving.
- Keep outputs bounded (`maxOutput`, result limits) so one call cannot flood the model's context.
- No domain logic here: project conventions belong in the agent's rules and skills.

## Next steps

- Use ripgrep for `files.search` when it is installed, for large repositories.
- A `files.patch` tool for multi-hunk edits, and `git` helpers if agents need more than `shell.run`.

## Pull requests and releases (agents open them)

Follow `CONTRIBUTING.md`. The owner reviews and merges; agents never merge a pull request, never merge the release
pull request and never tag, publish or create a GitHub release by hand. Published to npm as `@wawjs/ai-workspace` only
from the release pull request (Changesets, npm trusted publishing over OIDC with provenance).

1. `git switch master && git pull`, then `git switch -c <type>/<topic>` (`fix/`, `feat/`, `docs/`, `chore/`).
2. Make the change with its tests and docs; run `npm test`.
3. Write the changeset by hand as `.changeset/<topic>.md` (`'@wawjs/ai-workspace': patch|minor` and one or two sentences for
   app developers). `src/`, `package.json`, `README.md`, `AI.md`, `BREAKING.md` and `LICENSE` ship; a change to them needs a changeset, or an empty
   one (`npx changeset --empty`) when it ships nothing for users. CI, tests and repository docs need none.
4. Commit in conventional style with a plain message, push the branch, and open the pull request with
   `gh pr create --base master` and a body that follows `.github/PULL_REQUEST_TEMPLATE.md`. Request a Copilot review.
5. Watch CI and fix failures on the branch. The Changeset job fails when shipped files changed without a
   changeset; the Preview job publishes a pkg.pr.new build (never commit its URL).
6. After the owner merges, the Release workflow opens or updates "chore(release): publish". Check its version bump
   and `CHANGELOG.md` entry and tell the owner; merging it releases. `CHANGELOG.md` is written by Changesets, never by hand.
7. Our own `@wawjs/*` packages are `dependencies` at exact versions (owner decision 2026-12-20): never `^`, `~` or `||`, and `.npmrc` has `save-exact=true`. Raise one with `npm install @wawjs/<package>@<version>` in a pull request, after npm serves that version; framework
   libraries are `peerDependencies` with a bounded caret range, never `>=`.

## Writing and commits

- Never use the em dash in any text: code, comments, docs or commit messages.
- Commit messages carry no Co-Authored-By or other AI attribution.
- When the API or status changes, update the site catalog (https://github.com/IT-Kamianets/ai.itkamianets.com)
  and the package docs in webart-work.
