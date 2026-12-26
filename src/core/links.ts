/** Keep original spelling for navigation, but compare IDs like Obsidian's cache. */
export function normalizeBlockId(id: string): string {
	return id.toLowerCase();
}

export function isEscaped(text: string, offset: number): boolean {
	let i = offset;
	while (i > 0 && text[i - 1] === '\\') i--;
	return (offset - i) % 2 !== 0;
}

/** `#^abc` → `abc`; anything else → null. */
export function blockIdFromSubpath(subpath: string): string | null {
	const match = /^#\^([A-Za-z0-9-]+)$/.exec(subpath);
	return match?.[1] ? normalizeBlockId(match[1]) : null;
}

export interface BlockLinkMatch {
	/** Offset of the opening bracket within the scanned text. */
	from: number;
	/** Offset just past the link. */
	to: number;
	/** The link text inside the brackets, e.g. `Maxwell#^gauss`. */
	linktext: string;
	/** Note path part; empty for a link within the same note. */
	path: string;
	id: string;
}

/** Only the exact default block labels can be safely replaced. */
export function isDefaultLinkText(original: string, path: string, id: string): boolean {
	const label = original.trim().toLowerCase();
	const target = path.toLowerCase();
	const name = target.split('/').pop()?.replace(/\.md$/, '') ?? '';
	const block = '^' + normalizeBlockId(id);
	return label === target + '#' + block || label === block || label === '#' + block
		|| label === name + ' > ' + block || label === target + ' > ' + block
		|| (!path && !label);
}

/** Both link styles count towards numbering. Only unaliased links become widgets. */
export function findBlockLinks(text: string, includeAliases = false): BlockLinkMatch[] {
	const re = /\[\[([^[\]|#^\r\n]*)#\^([A-Za-z0-9-]+)(\|[^\]\r\n]*)?\]\]|\[([^[\]\r\n]*)\]\((<?)((?:[^#<>()\r\n]|\([^()\r\n]*\))*)#\^([A-Za-z0-9-]+)(>?)\)/g;
	const matches: BlockLinkMatch[] = [];
	for (const m of text.matchAll(re)) {
		const start = m.index;
		if (isEscaped(text, start) || (text[start - 1] === '!' && !isEscaped(text, start - 1))) continue;
		let path = m[1] ?? '';
		const spelling = m[2] ?? m[7] ?? '';
		if (m[4] !== undefined) {
			if (Boolean(m[5]) !== Boolean(m[8])) continue;
			try {
				path = decodeURIComponent(m[6] ?? '');
			} catch {
				continue;
			}
			if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(path)) continue;
			if (!includeAliases && !isDefaultLinkText(m[4], path, spelling)) continue;
		} else if (m[3] && !includeAliases) continue;
		matches.push({
			from: start, to: start + m[0].length,
			linktext: `${path}#^${spelling}`, path, id: normalizeBlockId(spelling),
		});
	}
	return matches;
}

/**
 * What to show for an unaliased block link with no equation number, or null to leave it to Obsidian.
 * Obsidian's Live Preview shows a same-note `[[#^id]]` as empty text, so show `#^id` instead.
 */
export function unnumberedLinkText(link: Pick<BlockLinkMatch, 'path' | 'linktext'>): string | null {
	return link.path ? null : link.linktext;
}
