import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { defineTool, type Tool } from '@wawjs/ai-core';
import { confine, globToRegExp, IGNORED } from './paths.js';

export interface WorkspaceOptions {
	/**
	 * The folder the tools work in. Nothing outside it can be read or changed. Default: the folder the
	 * agent gives each call (its session's project folder, or the agent's cwd), so one set of tools serves
	 * every project of the agent.
	 */
	root?: string;
	/** Offer only the read tools. Default false. */
	readOnly?: boolean;
	/** Offer shell.run. Default true (it always needs the user's approval unless trusted). */
	commands?: boolean;
	/** The shell for shell.run. Default: bash when found on PATH... otherwise the system shell. */
	shell?: string | boolean;
	/** Seconds a command may run. Default 120. */
	commandTimeoutSec?: number;
	/** Characters of output a tool returns before it cuts the rest. Default 30000. */
	maxOutput?: number;
	/** Extra environment for commands. Secrets set here reach the commands, never the model. */
	env?: Record<string, string>;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}\n... (${text.length - max} more characters cut)` : text);

const isBinary = (buffer: Buffer) => buffer.subarray(0, 8000).includes(0);

async function walk(dir: string, rel: string, depth: number, onFile: (relPath: string, isDir: boolean) => boolean | void): Promise<boolean> {
	let entries;
	try {
		entries = await readdir(dir, { withFileTypes: true });
	} catch {
		return true;
	}
	entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
	for (const entry of entries) {
		const relPath = rel ? `${rel}/${entry.name}` : entry.name;
		const isDir = entry.isDirectory();
		if (onFile(relPath, isDir) === false) return false;
		if (isDir && depth > 1 && !IGNORED.has(entry.name)) {
			if (!(await walk(join(dir, entry.name), relPath, depth - 1, onFile))) return false;
		}
	}
	return true;
}

/** Tools to list, read, search, write, edit and delete files, and run commands, inside one folder. */
export function workspaceTools(options: WorkspaceOptions): Tool[] {
	const rootOf = (ctx: { cwd: string }) => options.root ?? ctx.cwd;
	const max = options.maxOutput ?? 30_000;
	const read: Tool[] = [
		defineTool<{ path?: string; depth?: number }>({
			name: 'files.list',
			description: `Lists files and folders under a folder of the workspace, folders first. Skips ${[...IGNORED].slice(0, 5).join(', ')} and similar build folders inside the tree.`,
			input: {
				type: 'object',
				properties: {
					path: { type: 'string', description: 'A folder relative to the workspace. Default: the workspace.' },
					depth: { type: 'integer', minimum: 1, maximum: 6, description: 'How many levels. Default 2.' },
				},
				additionalProperties: false,
			},
			access: ['read'],
			run: async ({ path = '.', depth = 2 }, ctx) => {
				const root = rootOf(ctx);
				const { absolute, relative } = await confine(root, path);
				const lines: string[] = [];
				const limit = 1000;
				const complete = await walk(absolute, '', depth, (rel, isDir) => {
					if (lines.length >= limit) return false;
					lines.push(isDir ? `${rel}/` : rel);
				});
				if (!lines.length) return `${relative}: empty folder`;
				return lines.join('\n') + (complete ? '' : `\n... (stopped at ${limit} entries; list a subfolder)`);
			},
		}),
		defineTool<{ path: string; offset?: number; limit?: number }>({
			name: 'files.read',
			description: 'Reads a text file of the workspace with line numbers. Use offset and limit for long files.',
			input: {
				type: 'object',
				properties: {
					path: { type: 'string', minLength: 1 },
					offset: { type: 'integer', minimum: 1, description: 'First line, from 1. Default 1.' },
					limit: { type: 'integer', minimum: 1, maximum: 5000, description: 'Lines to read. Default 1000.' },
				},
				required: ['path'],
				additionalProperties: false,
			},
			access: ['read'],
			run: async ({ path, offset = 1, limit = 1000 }, ctx) => {
				const root = rootOf(ctx);
				const { absolute } = await confine(root, path);
				const info = await stat(absolute);
				if (info.isDirectory()) return { output: `${path} is a folder; use files.list.`, isError: true };
				if (info.size > 20 * 1024 * 1024) return { output: `${path} is ${Math.round(info.size / 1048576)} MB, too large to read.`, isError: true };
				const buffer = await readFile(absolute);
				if (isBinary(buffer)) return { output: `${path} is a binary file (${info.size} bytes).`, isError: true };
				const lines = buffer.toString('utf8').split(/\r?\n/);
				const slice = lines.slice(offset - 1, offset - 1 + limit);
				const numbered = slice.map((line, i) => `${String(offset + i).padStart(5)}  ${line}`).join('\n');
				const rest = lines.length - (offset - 1 + slice.length);
				return clip(numbered, max) + (rest > 0 ? `\n... (${rest} more lines; read with offset ${offset + slice.length})` : '');
			},
		}),
		defineTool<{ pattern: string; path?: string; glob?: string; ignoreCase?: boolean; maxResults?: number }>({
			name: 'files.search',
			description: 'Searches text files of the workspace for a regular expression and returns matching lines as path:line: text. Narrow it with path and glob (such as *.ts or src/**/*.json).',
			input: {
				type: 'object',
				properties: {
					pattern: { type: 'string', minLength: 1 },
					path: { type: 'string' },
					glob: { type: 'string' },
					ignoreCase: { type: 'boolean' },
					maxResults: { type: 'integer', minimum: 1, maximum: 1000, description: 'Default 100.' },
				},
				required: ['pattern'],
				additionalProperties: false,
			},
			access: ['read'],
			run: async ({ pattern, path = '.', glob, ignoreCase = false, maxResults = 100 }, ctx) => {
				const root = rootOf(ctx);
				let regex: RegExp;
				try {
					regex = new RegExp(pattern, ignoreCase ? 'i' : '');
				} catch (error) {
					return { output: `Not a valid regular expression: ${(error as Error).message}`, isError: true };
				}
				const { absolute, relative } = await confine(root, path);
				const filter = glob ? globToRegExp(glob) : undefined;
				const files: string[] = [];
				const base = relative === '.' ? '' : relative;
				if ((await stat(absolute)).isFile()) files.push(base);
				else
					await walk(absolute, '', 30, (rel, isDir) => {
						if (!isDir && (!filter || filter.test(rel))) files.push(base ? `${base}/${rel}` : rel);
						return files.length < 20_000;
					});
				const hits: string[] = [];
				for (const file of files) {
					let buffer: Buffer;
					try {
						// A file link that leads outside the workspace is skipped, like any other path outside it.
						const full = (await confine(root, file)).absolute;
						const info = await stat(full);
						if (info.size > 2 * 1024 * 1024) continue;
						buffer = await readFile(full);
					} catch {
						continue;
					}
					if (isBinary(buffer)) continue;
					const lines = buffer.toString('utf8').split(/\r?\n/);
					for (let i = 0; i < lines.length; i++) {
						if (regex.test(lines[i])) {
							hits.push(`${file}:${i + 1}: ${lines[i].trim().slice(0, 300)}`);
							if (hits.length >= maxResults) return clip(hits.join('\n'), max) + `\n... (stopped at ${maxResults} matches)`;
						}
					}
				}
				return hits.length ? clip(hits.join('\n'), max) : `No matches for ${pattern} in ${relative}.`;
			},
		}),
	];
	if (options.readOnly) return read;

	const write: Tool[] = [
		defineTool<{ path: string; content: string }>({
			name: 'files.write',
			description: 'Creates or replaces a text file of the workspace with the given content. Prefer files.edit for small changes to an existing file.',
			input: {
				type: 'object',
				properties: { path: { type: 'string', minLength: 1 }, content: { type: 'string' } },
				required: ['path', 'content'],
				additionalProperties: false,
			},
			access: ['write'],
			summary: ({ path, content }) => `Write ${path} (${content.split('\n').length} lines).`,
			run: async ({ path, content }, ctx) => {
				const root = rootOf(ctx);
				const { absolute, relative } = await confine(root, path);
				let existed = true;
				try {
					if ((await stat(absolute)).isDirectory()) return { output: `${path} is a folder.`, isError: true };
				} catch {
					existed = false;
				}
				await mkdir(dirname(absolute), { recursive: true });
				await writeFile(absolute, content);
				return `${existed ? 'Replaced' : 'Created'} ${relative} (${content.split('\n').length} lines).`;
			},
		}),
		defineTool<{ path: string; oldText: string; newText: string; replaceAll?: boolean }>({
			name: 'files.edit',
			description: 'Replaces exact text in a file of the workspace. oldText must appear exactly once (include enough surrounding lines), unless replaceAll is true.',
			input: {
				type: 'object',
				properties: {
					path: { type: 'string', minLength: 1 },
					oldText: { type: 'string', minLength: 1 },
					newText: { type: 'string' },
					replaceAll: { type: 'boolean' },
				},
				required: ['path', 'oldText', 'newText'],
				additionalProperties: false,
			},
			access: ['write'],
			summary: ({ path, oldText, newText }) => `Edit ${path}: replace ${oldText.split('\n').length} line(s) with ${newText.split('\n').length}.`,
			run: async ({ path, oldText, newText, replaceAll = false }, ctx) => {
				const root = rootOf(ctx);
				const { absolute, relative } = await confine(root, path);
				const text = await readFile(absolute, 'utf8');
				const crlf = text.includes('\r\n');
				const normalize = (s: string) => (crlf ? s.replace(/\r?\n/g, '\r\n') : s);
				const find = normalize(oldText);
				const count = text.split(find).length - 1;
				if (count === 0) return { output: `oldText was not found in ${relative}. Read the file again and copy the text exactly.`, isError: true };
				if (count > 1 && !replaceAll) return { output: `oldText appears ${count} times in ${relative}; add surrounding lines to make it unique, or set replaceAll.`, isError: true };
				await writeFile(absolute, replaceAll ? text.split(find).join(normalize(newText)) : text.replace(find, () => normalize(newText)));
				return `Edited ${relative} (${replaceAll ? count : 1} replacement${count > 1 && replaceAll ? 's' : ''}).`;
			},
		}),
		defineTool<{ path: string }>({
			name: 'files.delete',
			description: 'Deletes a file or an empty folder of the workspace.',
			input: { type: 'object', properties: { path: { type: 'string', minLength: 1 } }, required: ['path'], additionalProperties: false },
			access: ['delete'],
			summary: ({ path }) => `Delete ${path}.`,
			run: async ({ path }, ctx) => {
				const root = rootOf(ctx);
				const { absolute, relative } = await confine(root, path);
				if (relative === '.') return { output: 'The workspace folder itself cannot be deleted.', isError: true };
				const info = await stat(absolute);
				if (info.isDirectory() && (await readdir(absolute)).length) return { output: `${relative} is a folder that is not empty.`, isError: true };
				await rm(absolute, { recursive: info.isDirectory() });
				return `Deleted ${relative}.`;
			},
		}),
	];

	if (options.commands === false) return [...read, ...write];
	const timeout = (options.commandTimeoutSec ?? 120) * 1000;
	const run = defineTool<{ command: string; cwd?: string; timeoutSec?: number }>({
		name: 'shell.run',
		description:
			'Runs a shell command in the workspace (or a folder inside it) and returns its exit code and output: builds, tests, git, package managers. Do not use it to read or change files when the files tools can.',
		input: {
			type: 'object',
			properties: {
				command: { type: 'string', minLength: 1 },
				cwd: { type: 'string', description: 'A folder relative to the workspace. Default: the workspace.' },
				timeoutSec: { type: 'integer', minimum: 1, maximum: 1800 },
			},
			required: ['command'],
			additionalProperties: false,
		},
		access: ['execute'],
		summary: ({ command, cwd }) => `Run: ${command}${cwd ? ` (in ${cwd})` : ''}`,
		run: async ({ command, cwd = '.', timeoutSec }, ctx) => {
			const { signal } = ctx;
			const { absolute } = await confine(rootOf(ctx), cwd);
			const limit = timeoutSec ? timeoutSec * 1000 : timeout;
			return new Promise((resolveRun) => {
				const child = spawn(command, { cwd: absolute, shell: options.shell ?? true, windowsHide: true, env: { ...process.env, ...options.env } });
				let out = '';
				const add = (chunk: Buffer) => {
					if (out.length < max * 2) out += chunk.toString();
				};
				child.stdout.on('data', add);
				child.stderr.on('data', add);
				let timedOut = false;
				const timer = setTimeout(() => {
					timedOut = true;
					child.kill();
				}, limit);
				const onAbort = () => child.kill();
				signal.addEventListener('abort', onAbort, { once: true });
				child.on('error', (error) => {
					clearTimeout(timer);
					resolveRun({ output: `Could not run the command: ${error.message}`, isError: true });
				});
				child.on('close', (code) => {
					clearTimeout(timer);
					signal.removeEventListener('abort', onAbort);
					const header = timedOut ? `Stopped after ${limit / 1000} s.` : signal.aborted ? 'Cancelled.' : `Exit code ${code}.`;
					const body = clip(out.trim(), max);
					resolveRun({ output: body ? `${header}\n${body}` : header, isError: timedOut || code !== 0 });
				});
			});
		},
	});
	return [...read, ...write, run];
}
