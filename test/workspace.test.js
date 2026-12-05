import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgent } from '@wawjs/ai-core';
import { scriptedProvider, textStep, toolStep } from '@wawjs/ai-core/testing';
import { workspaceTools, confine, globToRegExp, packageName } from '../dist/index.js';

let root;
let outside;
const ctx = () => ({ sessionId: 's', callId: 'c', signal: new AbortController().signal, cwd: root });
const toolsOf = (opts = {}) => Object.fromEntries(workspaceTools({ root, ...opts }).map((t) => [t.name, t]));

before(async () => {
	root = await mkdtemp(join(tmpdir(), 'ai-workspace-'));
	outside = await mkdtemp(join(tmpdir(), 'ai-workspace-outside-'));
	await mkdir(join(root, 'src', 'lib'), { recursive: true });
	await mkdir(join(root, 'node_modules', 'dep'), { recursive: true });
	await writeFile(join(root, 'package.json'), '{\n  "name": "demo"\n}\n');
	await writeFile(join(root, 'src', 'index.ts'), "import { add } from './lib/math.js';\nexport const total = add(1, 2);\n");
	await writeFile(join(root, 'src', 'lib', 'math.ts'), 'export function add(a: number, b: number) {\n\treturn a + b;\n}\n');
	await writeFile(join(root, 'node_modules', 'dep', 'index.js'), 'export function add() {}\n');
	await writeFile(join(root, 'logo.png'), Buffer.from([137, 80, 78, 71, 0, 0, 0, 13]));
	await writeFile(join(outside, 'secret.txt'), 'outside secret');
	try {
		await symlink(outside, join(root, 'escape'), 'junction');
	} catch {
		// Links may be unavailable; the confinement test then checks paths only.
	}
});

after(async () => {
	await rm(root, { recursive: true, force: true });
	await rm(outside, { recursive: true, force: true });
});

test('the entry point exports the package name', () => assert.equal(packageName, '@wawjs/ai-workspace'));

test('tools and access: read only, no commands, everything', () => {
	assert.deepEqual(Object.keys(toolsOf({ readOnly: true })), ['files.list', 'files.read', 'files.search']);
	assert.deepEqual(Object.keys(toolsOf({ commands: false })), ['files.list', 'files.read', 'files.search', 'files.write', 'files.edit', 'files.delete']);
	const all = workspaceTools({ root });
	assert.deepEqual(all.map((t) => t.access.join()), ['read', 'read', 'read', 'write', 'write', 'delete', 'execute']);
});

test('confine refuses paths and links that leave the workspace', async () => {
	assert.equal((await confine(root, 'src/../package.json')).relative, 'package.json');
	await assert.rejects(confine(root, '../x'), /outside the workspace/);
	await assert.rejects(confine(root, outside), /outside the workspace/);
	try {
		await stat(join(root, 'escape'));
		await assert.rejects(confine(root, 'escape/secret.txt'), /leads outside/);
	} catch (error) {
		if (error.code !== 'ENOENT') throw error;
	}
	const t = toolsOf();
	await assert.rejects(t['files.read'].run({ path: '../outside.txt' }, ctx()), /outside the workspace/);
});

test('confine follows a dangling link, so a write through it cannot leave the workspace', async (t) => {
	const junction = join(root, 'dangling-folder');
	const link = join(root, 'dangling.txt');
	const target = join(outside, 'created.txt');
	let made = 0;
	try {
		await symlink(join(outside, 'missing-folder'), junction, 'junction');
		made++;
		await assert.rejects(confine(root, 'dangling-folder/new.txt'), /leads outside/);
	} catch (error) {
		if (made) throw error;
	}
	try {
		await symlink(target, link, 'file');
	} catch {
		if (!made) t.skip('links are not available here');
		return void (await rm(junction, { force: true }));
	}
	try {
		await assert.rejects(confine(root, 'dangling.txt'), /leads outside/);
		await assert.rejects(toolsOf()['files.write'].run({ path: 'dangling.txt', content: 'planted' }, ctx()), /leads outside/);
		await assert.rejects(stat(target), { code: 'ENOENT' });
	} finally {
		await rm(link, { force: true });
		await rm(junction, { force: true });
	}
});

test('files.search does not read files through links that lead outside', async (t) => {
	const link = join(root, 'leak.txt');
	try {
		await symlink(join(outside, 'secret.txt'), link, 'file');
	} catch {
		return t.skip('file links are not available here');
	}
	try {
		const out = await toolsOf()['files.search'].run({ pattern: 'secret' }, ctx());
		assert.ok(!out.includes('leak.txt:1'), out);
	} finally {
		await rm(link, { force: true });
	}
});

test('files.list shows folders first and skips build folders inside the tree', async () => {
	const out = await toolsOf()['files.list'].run({ depth: 3 }, ctx());
	const lines = out.split('\n');
	assert.ok(lines.indexOf('src/') < lines.indexOf('package.json'));
	assert.ok(lines.includes('src/lib/math.ts'));
	assert.ok(lines.includes('node_modules/'), 'the folder is listed');
	assert.ok(!lines.some((l) => l.startsWith('node_modules/dep')), 'but not walked into');
});

test('files.read numbers lines, pages long files, refuses binaries and folders', async () => {
	const t = toolsOf();
	assert.equal(await t['files.read'].run({ path: 'src/lib/math.ts' }, ctx()), '    1  export function add(a: number, b: number) {\n    2  \treturn a + b;\n    3  }\n    4  ');
	const page = await t['files.read'].run({ path: 'src/lib/math.ts', offset: 2, limit: 1 }, ctx());
	assert.match(page, /^    2  \treturn a \+ b;\n\.\.\. \(2 more lines; read with offset 3\)$/);
	assert.match((await t['files.read'].run({ path: 'logo.png' }, ctx())).output, /binary file/);
	assert.match((await t['files.read'].run({ path: 'src' }, ctx())).output, /is a folder/);
});

test('files.search finds lines with globs, skips node_modules and binaries', async () => {
	const t = toolsOf();
	const out = await t['files.search'].run({ pattern: 'function add' }, ctx());
	assert.equal(out, 'src/lib/math.ts:1: export function add(a: number, b: number) {');
	assert.match(await t['files.search'].run({ pattern: 'ADD', ignoreCase: true, glob: '*.ts' }, ctx()), /src\/index\.ts:1:/);
	assert.match(await t['files.search'].run({ pattern: 'name', glob: '*.ts' }, ctx()), /^No matches/);
	assert.match(await t['files.search'].run({ pattern: 'add', path: 'src/index.ts' }, ctx()), /^src\/index\.ts:1:/);
	assert.match((await t['files.search'].run({ pattern: '(' }, ctx())).output, /Not a valid regular expression/);
});

test('globToRegExp', () => {
	assert.ok(globToRegExp('*.ts').test('src/lib/math.ts'));
	assert.ok(!globToRegExp('*.ts').test('src/lib/math.tsx'));
	assert.ok(globToRegExp('src/**/*.ts').test('src/lib/math.ts'));
	assert.ok(globToRegExp('src/**/*.ts').test('src/index.ts'));
	assert.ok(!globToRegExp('src/**/*.ts').test('test/a.ts'));
	assert.ok(globToRegExp('*.{ts,json}').test('package.json'));
});

test('files.write, files.edit and files.delete', async () => {
	const t = toolsOf();
	assert.equal(await t['files.write'].run({ path: 'docs/notes.md', content: 'one\ntwo\ntwo\n' }, ctx()), 'Created docs/notes.md (4 lines).');
	assert.equal(await t['files.write'].run({ path: 'docs/notes.md', content: 'one\ntwo\ntwo\n' }, ctx()), 'Replaced docs/notes.md (4 lines).');
	assert.match((await t['files.edit'].run({ path: 'docs/notes.md', oldText: 'two', newText: '2' }, ctx())).output, /appears 2 times/);
	assert.equal(await t['files.edit'].run({ path: 'docs/notes.md', oldText: 'one\ntwo', newText: 'ONE\ntwo' }, ctx()), 'Edited docs/notes.md (1 replacement).');
	assert.equal(await t['files.edit'].run({ path: 'docs/notes.md', oldText: 'two', newText: '2', replaceAll: true }, ctx()), 'Edited docs/notes.md (2 replacements).');
	assert.equal(await readFile(join(root, 'docs', 'notes.md'), 'utf8'), 'ONE\n2\n2\n');
	assert.match((await t['files.edit'].run({ path: 'docs/notes.md', oldText: 'missing', newText: 'x' }, ctx())).output, /was not found/);
	assert.match((await t['files.delete'].run({ path: 'docs' }, ctx())).output, /not empty/);
	assert.equal(await t['files.delete'].run({ path: 'docs/notes.md' }, ctx()), 'Deleted docs/notes.md.');
	assert.match((await t['files.delete'].run({ path: '.' }, ctx())).output, /cannot be deleted/);
});

test('files.edit keeps Windows line endings', async () => {
	const t = toolsOf();
	await writeFile(join(root, 'crlf.txt'), 'a\r\nb\r\nc\r\n');
	await t['files.edit'].run({ path: 'crlf.txt', oldText: 'a\nb', newText: 'A\nB' }, ctx());
	assert.equal(await readFile(join(root, 'crlf.txt'), 'utf8'), 'A\r\nB\r\nc\r\n');
});

test('shell.run returns the exit code and output, and stops at the timeout', async () => {
	const t = toolsOf();
	const node = `"${process.execPath}"`;
	assert.equal(await t['shell.run'].run({ command: `${node} -e "console.log('hello')"` }, ctx()).then((r) => (typeof r === 'string' ? r : r.output)), 'Exit code 0.\nhello');
	const failed = await t['shell.run'].run({ command: `${node} -e "console.error('bad'); process.exit(3)"` }, ctx());
	assert.deepEqual(failed, { output: 'Exit code 3.\nbad', isError: true });
	const inSrc = await t['shell.run'].run({ command: `${node} -e "console.log(process.cwd())"`, cwd: 'src' }, ctx());
	assert.match(inSrc.output, /src$/);
	const slow = await t['shell.run'].run({ command: `${node} -e "setTimeout(() => {}, 10000)"`, timeoutSec: 1 }, ctx());
	assert.equal(slow.isError, true);
	assert.match(slow.output, /^Stopped after 1 s\./);
	await assert.rejects(t['shell.run'].run({ command: 'echo', cwd: '..' }, ctx()), /outside the workspace/);
});

test('an agent fixes a file and runs a check, asking before the edit and the command', async () => {
	const provider = scriptedProvider([
		toolStep('files.search', { pattern: 'return a \\+ b' }),
		toolStep('files.edit', { path: 'src/lib/math.ts', oldText: 'return a + b;', newText: 'return a + b + 0;' }),
		toolStep('shell.run', { command: `"${process.execPath}" -e "console.log('ok')"` }),
		textStep('Done.'),
	]);
	const asked = [];
	const result = await createAgent({ name: 'w', provider, tools: workspaceTools({ root }), cwd: root }).run('x', {
		approve: async (r) => (asked.push(r.summary), { approved: true }),
	});
	assert.equal(result.stopReason, 'end');
	assert.equal(asked.length, 2);
	assert.match(asked[0], /^Edit src\/lib\/math\.ts/);
	assert.match(asked[1], /^Run: /);
	assert.match(await readFile(join(root, 'src', 'lib', 'math.ts'), 'utf8'), /a \+ b \+ 0/);
});

test('without root, every call works in the folder the agent gives it', async () => {
	const { 'files.read': read, 'shell.run': run } = Object.fromEntries(workspaceTools({}).map((t) => [t.name, t]));
	const output = await read.run({ path: 'package.json' }, ctx());
	assert.match(typeof output === 'string' ? output : output.output, /"name": "demo"/);
	const other = { ...ctx(), cwd: outside };
	const secret = await read.run({ path: 'secret.txt' }, other);
	assert.match(typeof secret === 'string' ? secret : secret.output, /outside secret/);
	const refused = await read.run({ path: '../' + root.split(/[\/]/).pop() + '/package.json' }, other).catch((e) => ({ output: e.message, isError: true }));
	assert.equal(refused.isError, true, 'still confined to the call folder');
	assert.ok(run, 'shell.run is offered');
});
