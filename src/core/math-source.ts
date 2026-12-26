import { isEscaped, normalizeBlockId } from './links';

/**
 * Pure helpers for reading display math (`$$ … $$`) out of Markdown source.
 * No Obsidian imports, so everything here is unit-testable.
 */

/** Line-based view over a document: an array of strings or a CodeMirror `Text`. */
export interface LineSource {
	readonly lineCount: number;
	/** 0-based line access. */
	line(index: number): string;
}

export function linesOf(text: string): LineSource {
	const lines = text.split(/\r?\n/);
	return { lineCount: lines.length, line: (i) => lines[i] ?? '' };
}

export interface MathBlockInfo {
	/** 0-based line of the opening `$$`. */
	startLine: number;
	/** 0-based last line of the block, including a trailing `^id` line. */
	endLine: number;
	/** The block ID (`^id`), if any. */
	id: string | null;
	/** The TeX source between the delimiters. */
	tex: string;
}

const FENCE_RE = /^ {0,3}(`{3,}(?!.*`)|~{3,})/;
const LIST_RE = /^ {0,3}(?:[-+*]|\d{1,9}[.)])[ \t]+/;
const BLOCK_ID_LINE_RE = /^\s*\^([A-Za-z0-9-]+)\s*$/;

function mathEnd(line: string, start: number): number {
	for (let i = start; i < line.length; i++) {
		if (line[i] === '\\') i++;
		else if (line[i] === '%') return -1;
		else if (line.startsWith('$$', i)) return i;
	}
	return -1;
}

interface OpenMath {
	startLine: number;
	lines: string[];
}

/**
 * Read top-level displays in source order. Displays embedded in prose take
 * a slot in the rendered output but cannot claim a paragraph's block ID.
 * The optional callback sees only prose outside code, comments and math.
 */
export function scanMathBlocks(
	src: LineSource,
	from = 0,
	to = src.lineCount - 1,
	onProse?: (text: string) => void,
): MathBlockInfo[] {
	const blocks: MathBlockInfo[] = [];
	let fence: { marker: string; indent: number; quoteDepth: number } | null = null;
	let listIndent = 0;
	let comment = '';
	let open: OpenMath | null = null;
	const tokens = /`+|%%|<!--|\$\$?/g;

	for (let i = frontmatterEnd(src); i < src.lineCount && (i <= to || open); i++) {
		const line = src.line(i);
		let pos = 0;
		let nested = false;
		if (!open) {
			const prefix = /^(?: {0,3}>[ \t]?)+/.exec(line)?.[0] ?? '';
			const depth = prefix.split('>').length - 1;
			const body = line.slice(prefix.length);
			if (fence && (depth < fence.quoteDepth || (body.trim() && !body.startsWith(' '.repeat(fence.indent))))) {
				fence = null;
			}
			if (fence) {
				if (depth === fence.quoteDepth && isClosingFence(body.slice(fence.indent), fence.marker)) fence = null;
				continue;
			}
			const marker = LIST_RE.exec(body);
			if (marker) listIndent = marker[0].length;
			else if (body.trim() && !body.startsWith(' '.repeat(listIndent))) listIndent = 0;
			const content = body.slice(listIndent);
			if (!comment) {
				const opening = FENCE_RE.exec(content)?.[1];
				if (opening) {
					fence = { marker: opening, indent: listIndent, quoteDepth: depth };
					continue;
				}
				if (/^(?: {4}|\t)/.test(content)) continue;
			}
			nested = depth > 0 || listIndent > 0;
		}

		while (pos < line.length || open) {
			if (comment) {
				const end = line.indexOf(comment, pos);
				if (end < 0) break;
				pos = end + comment.length;
				comment = '';
				continue;
			}
			if (open) {
				const end = mathEnd(line, pos);
				if (end < 0) {
					open.lines.push(line.slice(pos));
					break;
				}
				open.lines.push(line.slice(pos, end));
				pos = end + 2;
				const after = line.slice(pos);
				let id = BLOCK_ID_LINE_RE.exec(after)?.[1];
				if (!after.trim() && i + 1 < src.lineCount) {
					id = BLOCK_ID_LINE_RE.exec(src.line(i + 1))?.[1];
					if (id) i++;
				}
				if (open.startLine >= from) blocks.push({
					startLine: open.startLine, endLine: i, id: id ? normalizeBlockId(id) : null,
					tex: open.lines.join('\n').trim(),
				});
				open = null;
				continue;
			}
			tokens.lastIndex = pos;
			const token = tokens.exec(line);
			if (!token) {
				onProse?.(line.slice(pos));
				break;
			}
			onProse?.(line.slice(pos, token.index));
			pos = tokens.lastIndex;
			if (isEscaped(line, token.index)) continue;
			const mark = token[0];
			if (mark === '%%' || mark === '<!--') {
				comment = mark === '%%' ? '%%' : '-->';
			} else if (mark[0] === '`') {
				const runs = /`+/g;
				runs.lastIndex = pos;
				for (let match = runs.exec(line); match; match = runs.exec(line)) {
					if (match[0] === mark) { pos = runs.lastIndex; break; }
				}
			} else if (mark === '$$' && !nested && token.index < 4 && !line.slice(0, token.index).trim()) {
				open = { startLine: i, lines: [] };
			} else if (mark === '$$') {
				const end = mathEnd(line, pos);
				if (end < 0) continue;
				if (!nested && i >= from) blocks.push({
					startLine: i, endLine: i, id: null, tex: line.slice(pos, end).trim(),
				});
				pos = end + 2;
			} else {
				const end = line.indexOf('$', pos);
				if (end >= 0 && line[end + 1] !== '$') pos = end + 1;
			}
		}
	}
	return blocks;
}

/** A block widget can map to the line after its source. Prefer an exact match. */
export function blockAtLine(blocks: readonly MathBlockInfo[], line: number, allowFollowingLine = true): MathBlockInfo | null {
	let left = 0;
	let right = blocks.length;
	while (left < right) {
		const mid = Math.floor((left + right) / 2);
		if (blocks[mid]!.endLine < line) left = mid + 1;
		else right = mid;
	}
	const current = blocks[left];
	if (current && current.startLine <= line) return current;
	const previous = blocks[left - 1];
	return allowFollowingLine && previous && previous.endLine + 1 === line ? previous : null;
}

function frontmatterEnd(src: LineSource): number {
	if (src.lineCount === 0 || src.line(0).trimEnd() !== '---') return 0;
	for (let i = 1; i < src.lineCount; i++) {
		if (/^(---|\.\.\.)\s*$/.test(src.line(i))) return i + 1;
	}
	return 0;
}

function isClosingFence(line: string, fence: string): boolean {
	const trimmed = line.trim();
	const char = fence.charAt(0);
	return trimmed.length >= fence.length && [...trimmed].every((c) => c === char);
}

export type EquationKind =
	| { kind: 'auto' }
	| { kind: 'tag'; tag: string }
	| { kind: 'none' };

const TAG_OPEN_RE = /\\tag\s*\*?\s*\{/g;
const TEXT_FORMAT_OPEN_RE = /\\(?:text(?:rm|bf|it|sf|tt|normal|sc|up)?|math(?:rm|bf|it|sf|tt)|operatorname|mbox|emph)\s*\{/g;
const NOTAG_RE = /\\(?:notag|nonumber)(?![A-Za-z])/g;
const ALIGNED = /\\begin\{((?:align|gather|eqnarray)\*?)\}([\s\S]*?)\\end\{\1\}/g;

function command(tex: string, re: RegExp): RegExpExecArray | null {
	re.lastIndex = 0;
	for (let m = re.exec(tex); m; m = re.exec(tex)) {
		if (!isEscaped(tex, m.index)) return m;
	}
	return null;
}

/** One block has one number. A partial suppression in an alignment leaves it numbered. */
export function classifyEquation(tex: string): EquationKind {
	const code = stripTexComments(tex);
	const tag = findGroup(code, TAG_OPEN_RE);
	if (tag) {
		const text = tagLabel(tag.content);
		return text ? { kind: 'tag', tag: text } : { kind: 'none' };
	}
	if (!command(code, NOTAG_RE)) return { kind: 'auto' };
	const body = command(code, ALIGNED)?.[2];
	const rows = body?.split(/\\\\(?:\s*\[[^\]]*\])?/);
	if (rows?.some((row) => row.trim() && !command(row, NOTAG_RE))) return { kind: 'auto' };
	return { kind: 'none' };
}

interface TexGroup {
	/** Offset of the command that opens the group. */
	from: number;
	/** Offset just past the closing brace. */
	to: number;
	content: string;
}

/** The first `{…}` group opened by `openRe` (which ends at the `{`), or null if there is none or it never closes. */
function findGroup(tex: string, openRe: RegExp): TexGroup | null {
	const open = command(tex, openRe);
	if (!open) return null;
	const start = open.index + open[0].length;
	let depth = 1;
	for (let i = start; i < tex.length; i++) {
		const char = tex[i];
		if (char === '\\') i++;
		else if (char === '{') depth++;
		else if (char === '}' && --depth === 0) return { from: open.index, to: i + 1, content: tex.slice(start, i) };
	}
	return null;
}

/** Plain text for a tag: drop text formatting such as `\text{…}`, and keep any other TeX as written. */
function tagLabel(raw: string): string {
	let label = raw;
	for (let group = findGroup(label, TEXT_FORMAT_OPEN_RE); group; group = findGroup(label, TEXT_FORMAT_OPEN_RE)) {
		label = label.slice(0, group.from) + group.content + label.slice(group.to);
	}
	// Keep math and unknown commands intact. In plain text, escaped braces
	// are literal and other braces only group the contents.
	if (!/[$\\]/.test(label.replace(/\\[_&%#${}]/g, ''))) {
		label = label.replace(/\\([_&%#${}])|[{}]/g, (_, literal?: string) => literal ?? '');
	}
	return label.trim();
}

/** Remove `% …` comments, keeping escaped `\%`. */
export function stripTexComments(tex: string): string {
	return tex
		.split('\n')
		.map((line) => {
			for (let i = 0; i < line.length; i++) {
				if (line[i] === '\\') i++;
				else if (line[i] === '%') return line.slice(0, i);
			}
			return line;
		})
		.join('\n');
}

/** Normalize display math source (with or without `$$ … $$` / trailing `^id`) for matching. */
export function normalizeEquationTex(raw: string): string {
	let body = raw.trim();
	if (body.startsWith('$$')) {
		body = body.slice(2).replace(/\$\$(?:\s*\^[A-Za-z0-9-]+)?\s*$/, '');
	}
	return body.replace(/\s+/g, ' ').trim();
}

/** Resolve the block ID for a rendered block inside a hover popover. */
export function resolveHoverEquationId(
	hoveredId: string | null,
	hoveredTex: string | undefined,
	sectionTex: string | null,
	uniqueByTex: string | null,
): string | null {
	if (hoveredId) {
		if (sectionTex !== null && hoveredTex !== undefined && hoveredTex !== sectionTex) {
			return uniqueByTex;
		}
		return hoveredId;
	}
	return sectionTex !== null ? uniqueByTex : null;
}
