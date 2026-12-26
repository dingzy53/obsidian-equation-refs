/**
 * Live Preview: number linked equations by setting an attribute on the math widgets Obsidian renders.
 */

import { EditorView, PluginValue, ViewPlugin, ViewUpdate } from '@codemirror/view';
import { EventRef, editorInfoField } from 'obsidian';
import { blockAtLine } from '../../core/math-source';
import { EquationLabel } from '../../core/numbering';
import type EquationRefsPlugin from '../../main';
import { DISPLAY_MATH, setEquationNumber } from '../dom';
import { labelInDoc, scanDoc } from './live-labels';

/** Block widgets for `$$` blocks, plus one-line `$$ … $$` rendered inside a line. */
const BLOCK_MATH = `:scope > .cm-embed-block.math ${DISPLAY_MATH}`;
const LINE_MATH = `:scope > .cm-line ${DISPLAY_MATH}`;
const TOP_LEVEL_MATH = `${BLOCK_MATH}, ${LINE_MATH}`;

export function equationNumbersInEditor(plugin: EquationRefsPlugin): ViewPlugin<PluginValue> {
	return ViewPlugin.define((view) => new EquationNumbersView(view, plugin));
}

class EquationNumbersView implements PluginValue {
	private readonly ref: EventRef;
	private destroyed = false;

	constructor(
		private readonly view: EditorView,
		private readonly plugin: EquationRefsPlugin,
	) {
		this.ref = plugin.numbers.onChange((path) => {
			if (path === null || path === this.view.state.field(editorInfoField, false)?.file?.path) this.schedule();
		});
		this.schedule();
	}

	update(update: ViewUpdate): void {
		if (update.docChanged || update.viewportChanged || update.geometryChanged) this.schedule();
	}

	destroy(): void {
		this.destroyed = true;
		this.plugin.numbers.offref(this.ref);
		for (const mathEl of this.mathEls()) setEquationNumber(mathEl, undefined);
	}

	private mathEls(): HTMLElement[] {
		return Array.from(this.view.contentDOM.querySelectorAll<HTMLElement>(TOP_LEVEL_MATH));
	}

	private schedule(): void {
		this.view.requestMeasure({
			key: this,
			read: () => this.destroyed ? [] : this.read(),
			write: (items) => {
				if (this.destroyed) return;
				for (const [mathEl, label] of items) setEquationNumber(mathEl, label);
			},
		});
	}

	private read(): [HTMLElement, EquationLabel | undefined][] {
		const { state } = this.view;
		const path = state.field(editorInfoField, false)?.file?.path;
		const doc = state.doc;
		const elements = this.mathEls();
		if (!elements.length) return [];
		const blocks = scanDoc(doc).note.equations;
		return elements.map((mathEl) => {
			if (!path) return [mathEl, undefined];
			try {
				const line = doc.lineAt(this.view.posAtDOM(mathEl)).number - 1;
				const block = blockAtLine(blocks, line, !mathEl.closest('.cm-line'));
				const id = block?.id;
				return [mathEl, id ? labelInDoc(this.plugin, path, doc, id) : undefined];
			} catch {
				// posAtDOM can throw while the widget is being replaced; the next update catches up.
				return [mathEl, undefined];
			}
		});
	}
}
