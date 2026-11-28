import { realpath } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

/** Folders skipped by listing and searching unless asked for. */
export const IGNORED = new Set(['node_modules', '.git', 'dist', 'build', '.angular', '.next', '.cache', 'coverage', 'Library', 'Temp', 'obj', '.vs']);

const inside = (root: string, target: string) => {
	const rel = relative(root, target);
	return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
};

/** The real path of the nearest part of `path` that exists, so a link cannot lead outside. */
async function realOfExisting(path: string): Promise<string> {
	let current = path;
	const missing: string[] = [];
	for (;;) {
		try {
			const real = await realpath(current);
			return missing.length ? resolve(real, ...missing.reverse()) : real;
		} catch {
			const parent = dirname(current);
			if (parent === current) return path;
			missing.push(current.slice(parent.length).replace(/^[\\/]/, ''));
			current = parent;
		}
	}
}

/**
 * Resolves a path given by the model against the workspace root and refuses anything outside it,
 * including through symbolic links. Returns the absolute path and the path relative to the root.
 */
export async function confine(root: string, path: string): Promise<{ absolute: string; relative: string }> {
	const realRoot = await realOfExisting(resolve(root));
	const target = resolve(realRoot, path || '.');
	if (!inside(realRoot, target)) throw new Error(`${path} is outside the workspace folder.`);
	const real = await realOfExisting(target);
	if (!inside(realRoot, real)) throw new Error(`${path} leads outside the workspace folder.`);
	return { absolute: target, relative: relative(realRoot, target).split(sep).join('/') || '.' };
}

/** A simple glob (`*.ts`, `src/**\/*.json`) as a regular expression over a relative path with `/`. */
export function globToRegExp(glob: string): RegExp {
	let out = '';
	for (let i = 0; i < glob.length; i++) {
		const c = glob[i];
		if (c === '*') {
			if (glob[i + 1] === '*') {
				out += glob[i + 2] === '/' ? '(?:.*/)?' : '.*';
				i += glob[i + 2] === '/' ? 2 : 1;
			} else out += '[^/]*';
		} else if (c === '?') out += '[^/]';
		else if (c === '{') {
			const end = glob.indexOf('}', i);
			out += `(?:${glob.slice(i + 1, end).split(',').map((s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&')).join('|')})`;
			i = end;
		} else out += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
	}
	return new RegExp(glob.includes('/') ? `^${out}$` : `(?:^|/)${out}$`);
}
