import { Events, MarkdownRenderChild, Plugin, TFile, parseLinktext } from 'obsidian';
import { HOVER_SOURCE } from './constants';
import { formatReference } from './core/format';
import { blockIdFromSubpath } from './core/links';
import { EquationLabel } from './core/numbering';
import { EquationNumbers } from './index/equation-numbers';
import { equationNumbersInEditor } from './render/live-preview/equation-numbers';
import { referenceLinksInEditor } from './render/live-preview/reference-links';
import { createReadingViewProcessor } from './render/reading-view';
import { DEFAULT_SETTINGS, EquationRefsSettings, readSettings } from './core/settings-model';
import { EquationRefsSettingTab } from './settings';

export default class EquationRefsPlugin extends Plugin {
	settings: EquationRefsSettings = { ...DEFAULT_SETTINGS };
	numbers!: EquationNumbers;
	readonly rendered = new Set<MarkdownRenderChild>();
	stopped = false;
	private saveQueue = Promise.resolve();
	private readonly hoveredBlocks = new Map<string, string>();

	async onload(): Promise<void> {
		this.settings = readSettings(await this.loadData());
		if (this.stopped) return;
		this.numbers = this.addChild(new EquationNumbers(this.app));

		this.addSettingTab(new EquationRefsSettingTab(this.app, this));
		this.registerHoverLinkSource(HOVER_SOURCE, { display: this.manifest.name, defaultMod: true });
		const workspaceEvents: Events = this.app.workspace;
		this.registerEvent(workspaceEvents.on('hover-link', (payload: unknown) => this.recordHoverLink(payload)));
		this.registerMarkdownPostProcessor(createReadingViewProcessor(this));
		this.registerEditorExtension([equationNumbersInEditor(this), referenceLinksInEditor(this)]);
	}

	onunload(): void {
		this.stopped = true;
		for (const item of this.rendered) item.unload();
		this.rendered.clear();
		this.hoveredBlocks.clear();
	}

	async saveSettings(): Promise<void> {
		const snapshot = { ...this.settings };
		const saved = this.saveQueue.then(() => this.saveData(snapshot));
		this.saveQueue = saved.catch((error: unknown) => {
			console.error('Equation Refs: could not save preferences', error);
		});
		await saved;
		if (!this.stopped) this.numbers.refreshAll();
	}

	/** Last block ID hovered for `path`, used to number multi-line block hover popovers. */
	hoveredBlockFor(path: string): string | null {
		return this.hoveredBlocks.get(path) ?? null;
	}

	private recordHoverLink(payload: unknown): void {
		if (!payload || typeof payload !== 'object') return;
		const { linktext, sourcePath } = payload as { linktext?: unknown; sourcePath?: unknown };
		if (typeof linktext !== 'string' || typeof sourcePath !== 'string') return;
		const { path, subpath } = parseLinktext(linktext);
		const target = path
			? this.app.metadataCache.getFirstLinkpathDest(path, sourcePath)
			: this.app.vault.getFileByPath(sourcePath);
		if (!target) return;
		const id = blockIdFromSubpath(subpath);
		this.hoveredBlocks.delete(target.path);
		if (!id) return;
		this.hoveredBlocks.set(target.path, id);
		// A newly attached popover captures its own target. Keep only a
		// small recent history for popovers that have not mounted yet.
		if (this.hoveredBlocks.size > 32) {
			const oldest = this.hoveredBlocks.keys().next().value;
			if (oldest !== undefined) this.hoveredBlocks.delete(oldest);
		}
	}

	/** The text shown for a link from `sourcePath` to an equation in `target`. */
	referenceText(sourcePath: string, target: TFile, label: EquationLabel): string {
		const template = sourcePath === target.path ? this.settings.sameNoteFormat : this.settings.otherNoteFormat;
		return formatReference(template, { n: label.text, note: target.basename });
	}
}
