import type { MarkdownPostProcessorContext } from 'obsidian';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type EquationRefsPlugin from '../src/main';
import { DISPLAY_MATH } from '../src/render/dom';
import { createReadingViewProcessor } from '../src/render/reading-view';

const { loadMathJax } = vi.hoisted(() => ({ loadMathJax: vi.fn(async () => {}) }));
interface Child { onload(): void; unload(): void }

vi.mock('obsidian', () => ({
	loadMathJax,
	parseLinktext: (text: string) => ({ path: text.split('#')[0], subpath: text.slice(text.indexOf('#')) }),
	MarkdownRenderChild: class {
		containerEl: HTMLElement;
		cleanup: (() => void)[] = [];
		constructor(el: HTMLElement) { this.containerEl = el; }
		addChild(child: Child) { child.onload(); this.register(() => child.unload()); }
		register(fn: () => void) { this.cleanup.push(fn); }
		onunload() {}
		unload() {
			this.onunload();
			for (const fn of this.cleanup.splice(0)) fn();
		}
	},
}));

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
});

const win = {
	setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
	clearTimeout: (id: number) => clearTimeout(id),
	requestAnimationFrame: (fn: () => void) => setTimeout(fn, 16),
	cancelAnimationFrame: (id: number) => clearTimeout(id),
};

class Element {
	win = win;
	textContent = '';
	attrs = new Map<string, string>();
	classes = new Set<string>();
	closest(_query: string): Element | null { return null; }
	getAttribute(key: string) { return this.attrs.get(key) ?? null; }
	setAttribute(key: string, value: string) { this.attrs.set(key, value); }
	removeAttribute(key: string) { this.attrs.delete(key); }
	addClass(name: string) { this.classes.add(name); }
	removeClass(name: string) { this.classes.delete(name); }
	setText(value: string) { this.textContent = value; }
}

function fixture(count: number, text = '$$ a $$ ^a\n$$ b $$ ^b') {
	const disconnect = vi.fn();
	let mutate = () => {};
	class Observer {
		constructor(fn: () => void) { mutate = fn; }
		observe() {}
		disconnect = disconnect;
	}
	const elements = Array.from({ length: count }, () => new Element());
	const links: Element[] = [];
	const root = {
		win, doc: { defaultView: { MutationObserver: Observer } },
		closest: (selector: string) => selector === '.print' ? new Element() : null,
		querySelectorAll: (query: string) => query === DISPLAY_MATH ? elements : query.startsWith('a.') ? links : [],
	};
	const listeners = new Set<(path: string | null) => void>();
	let present = true;
	const plugin = {
		app: {
			metadataCache: { getFirstLinkpathDest: (path: string) => present ? { path: path + '.md' } : null },
			vault: { getFileByPath: (path: string) => ({ path }) },
		},
		referenceText: () => '(1)',
		rendered: new Set<Child>(),
		hoveredBlockFor: () => 'a',
		numbers: {
			equationIds: () => [null, 'a', 'b'],
			equationTex: () => 'x',
			findUniqueIdByTex: () => null,
			onChange: (fn: (path: string | null) => void) => { listeners.add(fn); return fn; },
			offref: (fn: (path: string | null) => void) => listeners.delete(fn),
			get: (_path: string, id: string) => ({ text: id === 'a' ? '1' : '2', tagged: false }),
		},
	};
	const ctx = {
		getSectionInfo: () => ({ text, lineStart: 0, lineEnd: text.split('\n').length - 1 }),
		sourcePath: 'Note.md',
		addChild: (child: Child) => child.onload(),
	};
	const process = createReadingViewProcessor(plugin as unknown as EquationRefsPlugin);
	const render = () => process(root as unknown as HTMLElement, ctx as unknown as MarkdownPostProcessorContext);
	return { removeTarget: () => { present = false; }, render, disconnect, elements, links, mutate: () => mutate(), listeners, plugin };
}

it('waits for all displays even when the first equation is already present', async () => {
	const f = fixture(1);
	await f.render();
	await vi.advanceTimersByTimeAsync(100);
	expect(f.disconnect).not.toHaveBeenCalled();
	f.elements.push(new Element());
	f.mutate();
	f.mutate();
	await vi.advanceTimersByTimeAsync(100);
	expect(f.disconnect).toHaveBeenCalledOnce();
	expect(f.elements.map((el) => el.getAttribute('data-eq-number'))).toEqual(['(1)', '(2)']);
	expect(f.listeners.size).toBe(2);
	expect(vi.getTimerCount()).toBe(0);
});

it('disconnects even if no display ever renders', async () => {
	const f = fixture(0);
	await f.render();
	await vi.advanceTimersByTimeAsync(5000);
	expect(f.disconnect).toHaveBeenCalledOnce();
	expect(f.plugin.rendered.size).toBe(0);
	expect(vi.getTimerCount()).toBe(0);
});

it('stops immediately if MathJax fails to load', async () => {
	loadMathJax.mockRejectedValueOnce(new Error('offline'));
	const f = fixture(0);
	await f.render();
	await vi.advanceTimersByTimeAsync(0);
	expect(f.disconnect).toHaveBeenCalledOnce();
	expect(f.plugin.rendered.size).toBe(0);
	expect(vi.getTimerCount()).toBe(0);
});

it('restores links on target deletion and releases timers and listeners on unload', async () => {
	const f = fixture(2);
	const link = new Element();
	link.textContent = 'Other > ^a';
	link.setAttribute('data-href', 'Other#^a');
	f.links.push(link);
	await f.render();
	expect(link.textContent).toBe('(1)');
	f.removeTarget();
	for (const fn of f.listeners) fn('Other.md');
	expect(link.textContent).toBe('Other > ^a');
	expect(link.classes.has('eqref-link')).toBe(false);
	for (const child of f.plugin.rendered) child.unload();
	expect(f.listeners.size).toBe(0);
	expect(vi.getTimerCount()).toBe(0);
	expect(f.elements.every((el) => !el.getAttribute('data-eq-number'))).toBe(true);
});

it('uses the resolved embedded file if the host-relative link cannot be resolved again', async () => {
	const f = fixture(2);
	f.removeTarget();
	const embed = new Element();
	embed.setAttribute('src', '../Note#^b');
	f.elements[0]!.closest = (selector) => selector === '.internal-embed[src]' ? embed : null;
	await f.render();
	expect(f.elements[0]!.getAttribute('data-eq-number')).toBe('(2)');
});

it('keeps the pinned hover target when a later hover references identical TeX', async () => {
	const f = fixture(1, '$$ x $$');
	const panel = new Element();
	f.elements[0]!.closest = (selector) => selector.includes('hover-popover') || selector.includes('markdown-embed') ? panel : null;
	await f.render();
	f.plugin.hoveredBlockFor = () => 'b';
	for (const fn of f.listeners) fn(null);
	expect(f.elements[0]!.getAttribute('data-eq-number')).toBe('(1)');
});

it('matches a nested print container to the note order when the section covers only part of it', async () => {
	const f = fixture(3);
	await f.render();
	expect(f.elements.map((el) => el.getAttribute('data-eq-number'))).toEqual([null, '(1)', '(2)']);
});
