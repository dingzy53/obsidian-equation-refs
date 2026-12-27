import type { App } from 'obsidian';
import { describe, expect, it, vi } from 'vitest';
import { EquationNumbers } from '../src/index/equation-numbers';

vi.mock('obsidian', () => ({
	Component: class { registerEvent() {} },
	TFile: class {},
	debounce: (fn: () => void) => Object.assign(fn, { cancel() {} }),
	parseLinktext: (text: string) => ({ path: text.split('#')[0], subpath: text.slice(text.indexOf('#')) }),
	Events: class {
		callbacks = new Set<(path: string | null) => void>();
		on(_name: string, callback: (path: string | null) => void) {
			this.callbacks.add(callback);
			return callback;
		}
		trigger(_name: string, path: string | null) {
			for (const callback of this.callbacks) callback(path);
		}
	},
}));

function vault(size = 1) {
	const paths = Array.from({ length: size }, (_, i) => `Note${i}.md`);
	const source = 'Links.md';
	const target = paths[0]!;
	const listeners = new Map<string, (...args: unknown[]) => void>();
	const on = (name: string, fn: (...args: unknown[]) => void) => listeners.set(name, fn);
	const emit = (name: string, ...args: unknown[]) => listeners.get(name)?.(...args);
	const reads: ((data: string) => void)[] = [];
	const app = {
		workspace: { onLayoutReady: (fn: () => void) => on('layout', fn) },
		vault: {
			on, getFileByPath: (path: string) => ({ path }),
			cachedRead: () => new Promise<string>((resolve) => reads.push(resolve)),
		},
		metadataCache: {
			on, resolvedLinks: { [source]: { [target]: 1 } },
			getFirstLinkpathDest: (path: string) => ({ path }),
			getFileCache: (file: { path: string }) => file.path === source
				? { links: paths.map((path) => ({ link: path + '#^Foo' })) } : {},
		},
	};
	const numbers = new EquationNumbers(app as unknown as App);
	const changed = vi.fn();
	numbers.onChange(changed);
	numbers.onload();
	return { numbers, changed, emit, reads, target };
}

describe('equation index lifecycle', () => {
	it('ignores layout readiness after unload', () => {
		const { numbers, emit, reads } = vault();
		numbers.onunload();
		emit('layout');
		expect(reads).toHaveLength(0);
	});

	it('bounds reads and clears references while the first batch is in flight', async () => {
		const { numbers, changed, emit, reads, target } = vault(100);
		emit('layout');
		expect(reads).toHaveLength(12);
		expect(numbers.isReferenced(target, 'FOO')).toBe(true);
		numbers.onunload();
		for (const resolve of reads) resolve('$$ x $$ ^foo');
		await Promise.resolve();
		await Promise.resolve();
		expect(reads).toHaveLength(12);
		expect(changed).not.toHaveBeenCalled();
		expect(numbers.get(target, 'Foo')).toBeUndefined();
		expect(numbers.isReferenced(target, 'foo')).toBe(false);
	});

	it('uses fresh edits in preference to delayed cached text and clears all maps on unload', async () => {
		const { numbers, emit, reads, target } = vault();
		emit('layout');
		emit('changed', { path: target }, 'Intro $$v$$ here.\n$$ new $$ ^FOO');
		reads[0]!('$$ old $$ ^foo');
		await Promise.resolve();
		expect(numbers.get(target, 'Foo')?.text).toBe('1');
		expect(numbers.equationTex(target, 'Foo')).toBe('new');
		expect(numbers.equationIds(target)).toEqual([null, 'foo']);
		numbers.onunload();
		expect(numbers.equationTex(target, 'foo')).toBeUndefined();
		expect(numbers.equationIds(target)).toBeUndefined();
		expect(numbers.get(target, 'foo')).toBeUndefined();
	});

	it('never lets a pre-deletion read overwrite a new file at the same path', async () => {
		const { numbers, emit, reads, target } = vault();
		emit('layout');
		emit('deleted', { path: target });
		emit('changed', { path: target }, '$$ after $$ ^Foo');
		reads[0]!('$$ before $$ ^Foo');
		await Promise.resolve();
		expect(numbers.equationTex(target, 'foo')).toBe('after');
	});
});
