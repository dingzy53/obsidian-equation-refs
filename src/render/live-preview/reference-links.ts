/**
 * Live Preview: show unaliased links to numbered equations as their numbers,
 * and unnumbered same-note block links as `#^id` instead of Obsidian's empty text.
 * The raw link comes back while the cursor is inside it.
 */

import { syntaxTree } from '@codemirror/language';
import { EditorState, Extension, Prec, RangeSetBuilder, StateEffect } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, PluginValue, ViewPlugin, ViewUpdate, WidgetType } from '@codemirror/view';
import { EventRef, HoverParent, Keymap, editorInfoField, editorLivePreviewField } from 'obsidian';
import { HOVER_SOURCE } from '../../constants';
import { findBlockLinks, unnumberedLinkText } from '../../core/links';
import type EquationRefsPlugin from '../../main';
import { labelInDoc } from './live-labels';

const refresh = StateEffect.define<null>();

export function referenceLinksInEditor(plugin: EquationRefsPlugin): Extension {
	return Prec.high(
		ViewPlugin.define((view) => new ReferenceLinksView(view, plugin), {
			decorations: (value) => value.decorations,
		}),
	);
}

class ReferenceLinksView implements PluginValue {
	decorations: DecorationSet;
	private readonly ref: EventRef;
	private destroyed = false;
	private timer: number | null = null;
	private readonly win: Window;

	constructor(
		view: EditorView,
		private readonly plugin: EquationRefsPlugin,
	) {
		this.win = view.dom.win;
		this.decorations = this.build(view);
		this.ref = plugin.numbers.onChange(() => {
			// Never dispatch from inside another editor update.
			if (this.timer !== null) return;
			this.timer = this.win.setTimeout(() => {
				this.timer = null;
				if (!this.destroyed) view.dispatch({ effects: refresh.of(null) });
			});
		});
	}

	update(update: ViewUpdate): void {
		if (
			update.docChanged ||
			update.viewportChanged ||
			update.selectionSet ||
			update.focusChanged ||
			isLivePreview(update.startState) !== isLivePreview(update.state) ||
			update.transactions.some((tr) => tr.effects.some((e) => e.is(refresh)))
		) {
			this.decorations = this.build(update.view);
		}
	}

	destroy(): void {
		this.destroyed = true;
		if (this.timer !== null) this.win.clearTimeout(this.timer);
		this.plugin.numbers.offref(this.ref);
	}

	private build(view: EditorView): DecorationSet {
		const { state } = view;
		const source = state.field(editorInfoField, false)?.file;
		if (!source || !isLivePreview(state)) return Decoration.none;

		const { metadataCache } = this.plugin.app;
		const builder = new RangeSetBuilder<Decoration>();
		const tree = syntaxTree(state);

		for (const { from, to } of view.visibleRanges) {
			for (const link of findBlockLinks(state.sliceDoc(from, to))) {
				const start = from + link.from;
				const end = from + link.to;
				if (state.selection.ranges.some((r) => r.from <= end && r.to >= start)) continue;
				if (/code|math|comment|frontmatter|yaml/i.test(tree.resolveInner(start, 1).name)) continue;
				if (start === from && start > 0 && state.sliceDoc(start - 1, start) === '\\') continue;

				const target = link.path ? metadataCache.getFirstLinkpathDest(link.path, source.path) : source;
				const label = !target
					? undefined
					: target.path === source.path
						? labelInDoc(this.plugin, source.path, state.doc, link.id)
						: this.plugin.numbers.get(target.path, link.id);
				if (!target) continue;

				const text = label ? this.plugin.referenceText(source.path, target, label) : unnumberedLinkText(link);
				if (text === null) continue;
				builder.add(start, end, Decoration.replace({
					widget: new ReferenceWidget(this.plugin, text, link.linktext, source.path),
				}));
			}
		}
		return builder.finish();
	}
}

function isLivePreview(state: EditorState): boolean {
	return state.field(editorLivePreviewField, false) ?? false;
}

class ReferenceWidget extends WidgetType {
	constructor(
		private readonly plugin: EquationRefsPlugin,
		readonly text: string,
		readonly linktext: string,
		readonly sourcePath: string,
	) {
		super();
	}

	eq(other: ReferenceWidget): boolean {
		return other.text === this.text && other.linktext === this.linktext && other.sourcePath === this.sourcePath;
	}

	toDOM(view: EditorView): HTMLElement {
		const { workspace } = this.plugin.app;
		const hoverParent: HoverParent = view.state.field(editorInfoField, false) ?? { hoverPopover: null };
		const el = view.dom.doc.createElement('span');
		el.addClasses(['cm-hmd-internal-link', 'eqref-link']);
		el.setAttribute('role', 'link');
		el.setAttribute('aria-label', `${this.text} — ${this.linktext}`);
		el.tabIndex = 0;
		el.createSpan({ cls: 'cm-underline', text: this.text });
		el.addEventListener('keydown', (evt) => {
			if (evt.key !== 'Enter') return;
			evt.preventDefault();
			evt.stopPropagation();
			void workspace.openLinkText(this.linktext, this.sourcePath, Keymap.isModEvent(evt));
		});
		el.addEventListener('click', (evt) => {
			evt.preventDefault();
			void workspace.openLinkText(this.linktext, this.sourcePath, Keymap.isModEvent(evt));
		});
		el.addEventListener('mouseover', (evt) => {
			workspace.trigger('hover-link', {
				event: evt,
				source: HOVER_SOURCE,
				hoverParent,
				targetEl: el,
				linktext: this.linktext,
				sourcePath: this.sourcePath,
			});
		});
		return el;
	}

	/** Let the widget handle its own mouse events instead of moving the cursor into the link. */
	ignoreEvent(): boolean {
		return true;
	}
}
