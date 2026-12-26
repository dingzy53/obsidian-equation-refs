import { App, Component, EventRef, Events, TFile, debounce } from 'obsidian';
import { normalizeBlockId } from '../core/links';
import { linesOf, normalizeEquationTex, scanMathBlocks } from '../core/math-source';
import { EquationLabel, numberEquations, sameLabels } from '../core/numbering';
import { ReferenceIndex } from './reference-index';

/**
 * Keeps the equation numbers of every note that has linked equations, and
 * triggers `changed` (with the note path, or null for "everything") when they change.
 *
 * Numbers are computed ahead of time so that renderers, including PDF export, can read them synchronously.
 */
export class EquationNumbers extends Component {
	private readonly refs: ReferenceIndex;
	private readonly events = new Events();
	private labels = new Map<string, Map<string, EquationLabel>>();
	/** Block IDs of the display equations of numbered notes, in document order (null when unlabelled). */
	private order = new Map<string, (string | null)[]>();
	/** Normalized TeX by block ID for numbered equations, used to match block hover popovers. */
	private texById = new Map<string, Map<string, string>>();
	/** Guards against out-of-order async recomputes of the same note. */
	private generation = new Map<string, symbol>();
	private readonly queued = new Set<string>();
	private reads = 0;
	private stopped = false;
	private readonly scheduleRebuild = debounce(() => this.rebuild(), 500, true);
	version = 0;

	constructor(private app: App) {
		super();
		this.refs = new ReferenceIndex(app);
	}

	onload(): void {
		this.app.workspace.onLayoutReady(() => {
			if (this.stopped) return;
			this.rebuild();

			const { metadataCache, vault } = this.app;
			// The cache may still be indexing at startup; rebuild once it has resolved everything.
			const firstResolve = metadataCache.on('resolved', () => {
				metadataCache.offref(firstResolve);
				this.scheduleRebuild();
			});
			this.registerEvent(firstResolve);
			this.registerEvent(metadataCache.on('changed', (file, data) => this.onChanged(file, data)));
			this.registerEvent(metadataCache.on('deleted', (file) => this.onDeleted(file.path)));
			// Renames and new notes can change how links resolve; these are rare, so rebuild.
			this.registerEvent(vault.on('rename', (file, oldPath) => {
				if (file instanceof TFile && file.extension !== 'md' && !oldPath.endsWith('.md')) return;
				this.onDeleted(oldPath);
				this.scheduleRebuild();
			}));
			this.registerEvent(vault.on('create', (file) => {
				if (file instanceof TFile && file.extension === 'md') this.scheduleRebuild();
			}));
		});
	}

	onunload(): void {
		this.stopped = true;
		this.scheduleRebuild.cancel();
		this.refs.clear();
		this.generation.clear();
		this.queued.clear();
		this.labels.clear();
		this.order.clear();
		this.texById.clear();
		this.version++;
	}

	get(path: string, id: string): EquationLabel | undefined {
		return this.labels.get(path)?.get(normalizeBlockId(id));
	}

	/** True if anything in the vault links to block `id` of the note at `path`. */
	isReferenced(path: string, id: string): boolean {
		return this.refs.isReferenced(path, id);
	}

	/** IDs of a numbered note's display equations in document order, for matching rendered equations by position. */
	equationIds(path: string): readonly (string | null)[] | undefined {
		return this.order.get(path);
	}

	/** Normalized TeX of a numbered equation, if known. */
	equationTex(path: string, id: string): string | undefined {
		return this.texById.get(path)?.get(normalizeBlockId(id));
	}

	/** Block ID of the single numbered equation in `path` whose normalized TeX equals `tex`, or null. */
	findUniqueIdByTex(path: string, tex: string): string | null {
		const map = this.texById.get(path);
		if (!map) return null;
		let match: string | null = null;
		for (const [id, candidate] of map) {
			if (candidate !== tex) continue;
			if (match !== null) return null;
			match = id;
		}
		return match;
	}

	/** `callback(path)` runs when the numbers of `path` change; `path` is null when everything should refresh. */
	onChange(callback: (path: string | null) => void): EventRef {
		return this.events.on('changed', callback as (...data: unknown[]) => unknown);
	}

	offref(ref: EventRef): void {
		this.events.offref(ref);
	}

	/** Ask every view to redraw, e.g. after a settings change. */
	refreshAll(): void {
		this.notify(null);
	}

	private notify(path: string | null): void {
		if (this.stopped) return;
		this.version++;
		this.events.trigger('changed', path);
	}

	private rebuild(): void {
		if (this.stopped) return;
		this.refs.clear();
		this.queued.clear();
		this.generation.clear();
		const { metadataCache, vault } = this.app;
		for (const path of Object.keys(metadataCache.resolvedLinks)) {
			const file = vault.getFileByPath(path);
			if (file) this.refs.updateSource(file);
		}
		for (const path of this.labels.keys()) this.queued.add(path);
		for (const path of this.refs.targets()) this.queued.add(path);
		this.drain();
	}

	private onChanged(file: TFile, data: string): void {
		if (this.stopped) return;
		const affected = this.refs.updateSource(file);
		affected.delete(file.path);
		this.queued.delete(file.path);
		void this.recompute(file.path, data);
		for (const path of affected) this.enqueue(path);
		this.drain();
	}

	private onDeleted(path: string): void {
		if (this.stopped) return;
		this.queued.delete(path);
		this.generation.delete(path);
		this.order.delete(path);
		this.texById.delete(path);
		if (this.labels.delete(path)) this.notify(path);
		for (const target of this.refs.removeSource(path)) if (target !== path) this.enqueue(target);
		this.drain();
	}

	private enqueue(path: string): void {
		this.generation.delete(path);
		this.queued.add(path);
	}

	/** Bound I/O even if a rebuild overlaps edits or a second rebuild. */
	private drain(): void {
		while (!this.stopped && this.reads < 12 && this.queued.size) {
			const path = this.queued.values().next().value;
			if (path === undefined) break;
			this.queued.delete(path);
			this.reads++;
			void this.recompute(path).finally(() => {
				this.reads--;
				this.drain();
			});
		}
	}

	private async recompute(path: string, known?: string): Promise<void> {
		if (this.stopped) return;
		const gen = Symbol();
		this.generation.set(path, gen);
		let next: Map<string, EquationLabel> | undefined;
		let ids: (string | null)[] = [];
		const texMap = new Map<string, string>();
		const file = this.app.vault.getFileByPath(path);
		if (file && this.refs.hasReferences(path)) {
			try {
				const data = known ?? (await this.app.vault.cachedRead(file));
				if (this.generation.get(path) !== gen) return;
				const equations = scanMathBlocks(linesOf(data));
				next = numberEquations(equations, (id) => this.refs.isReferenced(path, id));
				ids = equations.map((e) => e.id);
				for (const eq of equations) {
					if (eq.id && next.has(eq.id)) texMap.set(eq.id, normalizeEquationTex(eq.tex));
				}
			} catch (err) {
				if (this.generation.get(path) === gen) {
					this.generation.delete(path);
					console.error(`Equation Refs: failed to number equations in ${path}`, err);
				}
				return;
			}
		}
		if (this.generation.get(path) !== gen) return; // a newer recompute is in flight

		this.generation.delete(path);
		const prev = this.labels.get(path);
		const prevIds = this.order.get(path);
		const prevTex = this.texById.get(path);
		if (next?.size) {
			this.labels.set(path, next);
			this.order.set(path, ids);
			this.texById.set(path, texMap);
		} else {
			this.labels.delete(path);
			this.order.delete(path);
			this.texById.delete(path);
		}
		if (!sameLabels(prev, next) || (next?.size && (
			prevIds?.length !== ids.length || ids.some((id, i) => id !== prevIds[i]) ||
			[...texMap].some(([id, tex]) => prevTex?.get(id) !== tex)
		))) this.notify(path);
	}
}
