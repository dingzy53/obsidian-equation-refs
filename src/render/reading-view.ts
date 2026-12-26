/**
 * Reading view, embeds, hover previews and PDF export: number linked equations
 * and show unaliased links to them as their numbers.
 */

import { MarkdownPostProcessor, MarkdownPostProcessorContext, MarkdownRenderChild, TFile, loadMathJax, parseLinktext } from 'obsidian';
import { blockIdFromSubpath, isDefaultLinkText } from '../core/links';
import { MathBlockInfo, linesOf, normalizeEquationTex, resolveHoverEquationId, scanMathBlocks } from '../core/math-source';
import { expectedDisplayMathCount, shouldAttachPendingMath } from '../core/pending-math';
import type EquationRefsPlugin from '../main';
import { DISPLAY_MATH, DISPLAY_MATH_PLACEHOLDER, setEquationNumber } from './dom';

interface EquationTarget {
	path: string;
	id: string;
}

interface ChildOwner {
	addChild(child: MarkdownRenderChild): void;
}

export function createReadingViewProcessor(plugin: EquationRefsPlugin): MarkdownPostProcessor {
	// getSectionInfo supplies the whole document. Reuse the latest scan for
	// subsequent sections, including their surrounding fence and list context.
	let previous: string | null = null;
	let all: MathBlockInfo[] = [];
	return (el, ctx) => {
		if (plugin.stopped) return;
		const info = ctx.getSectionInfo(el);
		let blocks: MathBlockInfo[] | null = null;
		if (info) {
			if (info.text !== previous) {
				previous = info.text;
				all = scanMathBlocks(linesOf(previous));
			}
			let left = 0;
			let right = all.length;
			while (left < right) {
				const mid = Math.floor((left + right) / 2);
				if (all[mid]!.startLine < info.lineStart) left = mid + 1;
				else right = mid;
			}
			blocks = [];
			for (let i = left; i < all.length && all[i]!.startLine <= info.lineEnd; i++) blocks.push(all[i]!);
		}
		numberEquations(plugin, el, ctx, blocks);
		formatReferenceLinks(plugin, el, ctx);
	};
}

function topLevel(el: HTMLElement, selector: string): HTMLElement[] {
	return Array.from(el.querySelectorAll<HTMLElement>(selector)).filter((m) => !isNested(m, el));
}

function numberEquations(
	plugin: EquationRefsPlugin,
	el: HTMLElement,
	ctx: MarkdownPostProcessorContext,
	blocks: MathBlockInfo[] | null,
): void {
	const path = ctx.sourcePath;
	const mathEls = topLevel(el, DISPLAY_MATH);
	const placeholders = topLevel(el, DISPLAY_MATH_PLACEHOLDER);
	const expected = expectedDisplayMathCount(blocks?.length ?? null, placeholders.length);
	if (!expected && !mathEls.length) return;

	const attach = (elements: HTMLElement[], owner: ChildOwner) => {
		const aligned = blocks?.length === elements.length;
		const ids = aligned ? blocks.map((block) => block.id)
			: !blocks || el.closest('.print') ? plugin.numbers.equationIds(path) : null;
		elements.forEach((mathEl, i) => {
			// Do not shift every subsequent label if MathJax omitted a row.
			const id = ids?.length === elements.length ? ids[i] : null;
			const tex = aligned ? normalizeEquationTex(blocks[i]!.tex) : null;
			const child = new EquationNumberChild(mathEl, plugin, path, id ? { path, id } : null, tex);
			child.apply(); // PDF export reads the DOM synchronously.
			owner.addChild(child);
		});
	};
	if (shouldAttachPendingMath(mathEls.length, expected)) attach(mathEls, ctx);
	else ctx.addChild(new PendingMathChild(el, plugin, expected, attach));
}

/** Math inside quotes, callouts, lists, tables or nested embeds is not a top-level equation. */
function isNested(node: HTMLElement, root: HTMLElement): boolean {
	for (let p = node.parentElement; p && p !== root; p = p.parentElement) {
		if (p.matches('blockquote, li, td, th, .callout, .markdown-embed')) return true;
	}
	return false;
}

class PendingMathChild extends MarkdownRenderChild {
	private observer: MutationObserver | null = null;
	private rafId: number | null = null;
	private timer: number | null = null;
	private stopped = false;

	constructor(
		containerEl: HTMLElement,
		private readonly plugin: EquationRefsPlugin,
		private readonly expected: number,
		private readonly attach: (elements: HTMLElement[], owner: ChildOwner) => void,
	) {
		super(containerEl);
	}

	onload(): void {
		if (this.plugin.stopped) return;
		this.plugin.rendered.add(this);
		this.tryAttach();
		if (this.stopped) return;
		const win = this.containerEl.win;
		const Observer = this.containerEl.doc.defaultView?.MutationObserver ?? MutationObserver;
		this.observer = new Observer(() => {
			if (this.stopped || this.rafId !== null) return;
			this.rafId = win.requestAnimationFrame(() => {
				this.rafId = null;
				this.tryAttach();
			});
		});
		this.observer.observe(this.containerEl, { childList: true, subtree: true });
		// A malformed equation or missing renderer must not keep a subtree
		// observer alive for the lifetime of an open note.
		this.timer = win.setTimeout(() => {
			this.tryAttach();
			this.stop();
		}, 5000);
		void this.waitForMathJax();
	}

	onunload(): void {
		this.stop();
	}

	private stop(): void {
		this.stopped = true;
		this.observer?.disconnect();
		this.observer = null;
		const win = this.containerEl.win;
		if (this.rafId !== null) win.cancelAnimationFrame(this.rafId);
		if (this.timer !== null) win.clearTimeout(this.timer);
		this.rafId = this.timer = null;
		this.plugin.rendered.delete(this);
	}

	private async waitForMathJax(): Promise<void> {
		try {
			await loadMathJax();
		} catch {
			this.stop();
			return;
		}
		this.tryAttach();
	}

	private tryAttach(): void {
		if (this.stopped) return;
		const mathEls = topLevel(this.containerEl, DISPLAY_MATH);
		if (!shouldAttachPendingMath(mathEls.length, this.expected)) return;
		this.stop();
		this.attach(mathEls, this);
	}
}

/** If `el` is inside an embed such as `![[Note#^id]]`, the note and block it shows. */
function embedTarget(plugin: EquationRefsPlugin, el: HTMLElement, sourcePath: string): { file: TFile; id: string | null } | null {
	const src = el.closest('.internal-embed[src]')?.getAttribute('src');
	if (!src) return null;
	const { path, subpath } = parseLinktext(src);
	// Relative paths were written in the host note. During embed rendering
	// sourcePath can already point at the resolved embedded file.
	const file = (path ? plugin.app.metadataCache.getFirstLinkpathDest(path, sourcePath) : null)
		?? ((!path || /^\.{1,2}\//.test(path)) ? plugin.app.vault.getFileByPath(sourcePath) : null);
	return file ? { file, id: blockIdFromSubpath(subpath) } : null;
}

class EquationNumberChild extends MarkdownRenderChild {
	private unloaded = false;
	private hoverTarget: EquationTarget | null = null;
	private lastPath: string | null = null;

	constructor(
		containerEl: HTMLElement,
		private readonly plugin: EquationRefsPlugin,
		private readonly sourcePath: string,
		private readonly fromSection: EquationTarget | null,
		private readonly sectionTex: string | null,
	) {
		super(containerEl);
	}

	onload(): void {
		if (this.plugin.stopped) return;
		this.plugin.rendered.add(this);
		const ref = this.plugin.numbers.onChange((path) => {
			if (path === null || path === this.lastPath || path === this.target()?.path) this.apply();
		});
		this.register(() => this.plugin.numbers.offref(ref));
		// Embeds are only attached to the document after post-processing; look again then.
		const win = this.containerEl.win;
		const frame = win.requestAnimationFrame(() => this.apply());
		this.register(() => win.cancelAnimationFrame(frame));
	}

	onunload(): void {
		this.unloaded = true;
		setEquationNumber(this.containerEl, undefined);
		this.plugin.rendered.delete(this);
	}

	apply(): void {
		if (this.unloaded || this.plugin.stopped) return;
		const target = this.target();
		this.lastPath = target?.path ?? null;
		setEquationNumber(this.containerEl, target ? this.plugin.numbers.get(target.path, target.id) : undefined);
	}

	private target(): EquationTarget | null {
		if (this.hoverTarget) return this.hoverTarget;
		const embed = embedTarget(this.plugin, this.containerEl, this.sourcePath);
		if (embed) {
			const id = embed.id ?? this.fromSection?.id;
			return id ? { path: embed.file.path, id } : null;
		}
		if (this.fromSection) return this.fromSection;
		if (this.containerEl.closest('.hover-popover') && this.containerEl.closest('.markdown-embed[data-type="block"]')) {
			const hoveredId = this.plugin.hoveredBlockFor(this.sourcePath);
			const hoveredTex = hoveredId ? this.plugin.numbers.equationTex(this.sourcePath, hoveredId) : undefined;
			const uniqueByTex = this.sectionTex !== null
				? this.plugin.numbers.findUniqueIdByTex(this.sourcePath, this.sectionTex)
				: null;
			const id = resolveHoverEquationId(hoveredId, hoveredTex, this.sectionTex, uniqueByTex);
			if (id) this.hoverTarget = { path: this.sourcePath, id };
			return this.hoverTarget;
		}
		return null;
	}
}

function formatReferenceLinks(plugin: EquationRefsPlugin, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
	for (const link of Array.from(el.querySelectorAll<HTMLElement>('a.internal-link[data-href*="#^"]'))) {
		const href = link.getAttribute('data-href') ?? '';
		const { path, subpath } = parseLinktext(href);
		const id = blockIdFromSubpath(subpath);
		if (!id) continue;
		const original = link.textContent ?? '';
		// Leave aliased links alone: Obsidian shows unaliased block links as "Note > ^id".
		if (!isDefaultLinkText(original, path, id)) continue;

		const child = new ReferenceLinkChild(link, plugin, ctx.sourcePath, path, id, original);
		child.apply();
		ctx.addChild(child);
	}
}

class ReferenceLinkChild extends MarkdownRenderChild {
	private lastTargetPath: string | null = null;

	constructor(
		containerEl: HTMLElement,
		private readonly plugin: EquationRefsPlugin,
		private readonly sourcePath: string,
		private readonly linkpath: string,
		private readonly id: string,
		private readonly originalText: string,
	) {
		super(containerEl);
	}

	onload(): void {
		if (this.plugin.stopped) return;
		this.plugin.rendered.add(this);
		const ref = this.plugin.numbers.onChange((path) => {
			if (path === null || path === this.lastTargetPath || path === this.targetFile()?.path) this.apply();
		});
		this.register(() => this.plugin.numbers.offref(ref));
	}

	onunload(): void {
		this.plugin.rendered.delete(this);
		this.restore();
	}

	apply(): void {
		if (this.plugin.stopped) return;
		const target = this.targetFile();
		this.lastTargetPath = target?.path ?? null;
		const label = target ? this.plugin.numbers.get(target.path, this.id) : undefined;
		if (target && label) {
			this.containerEl.setText(this.plugin.referenceText(this.sourcePath, target, label));
			this.containerEl.addClass('eqref-link');
		} else {
			this.restore();
		}
	}

	restore(): void {
		this.containerEl.setText(this.originalText);
		this.containerEl.removeClass('eqref-link');
	}

	private targetFile(): TFile | null {
		const { metadataCache, vault } = this.plugin.app;
		return this.linkpath ? metadataCache.getFirstLinkpathDest(this.linkpath, this.sourcePath) : vault.getFileByPath(this.sourcePath);
	}
}
