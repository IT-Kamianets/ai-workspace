# ai-workspace

Workspace tools for agents of the [IT Kamianets AI Framework](https://ai.itkamianets.com) (AI ITKP):
list, read, search, write, edit and delete files, and run commands, all inside one folder. Layer
**Integrations**. Coding agents such as wawCode are built on it.

> Status: **0.2.1**. Tested on Windows and Linux against a temporary workspace, including links that point outside.
> On npm as `@wawjs/ai-workspace`.

## Install

```bash
npm install @wawjs/ai-workspace
```

Node.js 24 and [`@wawjs/ai-core`](https://github.com/IT-Kamianets/ai-core). No other dependencies.

## Use it

```ts
import { createAgent } from '@wawjs/ai-core';
import { workspaceTools } from '@wawjs/ai-workspace';

const root = process.cwd();
const agent = createAgent({ name: 'coder', provider, tools: workspaceTools({ root }), cwd: root });
```

| Tool | Access | What it does |
|---|---|---|
| `files.list` | read | Files and folders, folders first, to a depth; build folders such as `node_modules`, `.git`, `dist`, `Library` are listed but not walked into. |
| `files.read` | read | A text file with line numbers, paged with `offset` and `limit`; refuses binaries and files over 20 MB. |
| `files.search` | read | Lines matching a regular expression, as `path:line: text`, narrowed by `path` and `glob` (`*.ts`, `src/**/*.json`, `*.{ts,json}`). |
| `files.write` | write | Creates or replaces a file, making folders as needed. |
| `files.edit` | write | Replaces exact text that must be unique (or `replaceAll`); keeps Windows line endings. |
| `files.delete` | delete | Deletes a file or an empty folder. |
| `shell.run` | execute | Runs a command in the workspace or a folder inside it; returns the exit code and output; stops at a timeout and when the turn is cancelled. |

Options: `root` (optional: without it, each call works in the folder the agent gives it, which is the
session's project folder when the agent has `workspaces`, else the agent's `cwd`; one set of tools then
serves every project), `readOnly`, `commands: false` (no `shell.run`), `shell` (default: the system
shell), `commandTimeoutSec` (default 120), `maxOutput` (characters, default 30000), `env` (extra
environment for commands).

## Safety

- Every path is resolved against `root` (or the call's folder), through real paths, so `..`, absolute paths and links or
  junctions that lead outside are refused, also links whose target does not exist yet. `files.search` skips
  files whose links lead outside.
- Writes, edits, deletes and commands need the user's approval (their access is not `read`); each shows a
  one-line summary such as `Edit src/app.ts: replace 3 line(s) with 4.` or `Run: npm test`.
- Commands run with the user's rights on the agent host. Trust a tool only after you know what it will run.

## Development

```bash
npm install
npm test
```

## License

MIT
