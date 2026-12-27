/**
 * Number a note's equations straight from its source text, for when the metadata cache is behind the editor.
 */

import { findBlockLinks } from './links';
import { LineSource, MathBlockInfo, linesOf, scanMathBlocks } from './math-source';
import { EquationLabel, numberEquations } from './numbering';

export interface NoteEquations {
	/** Top-level display equations in document order. */
	equations: MathBlockInfo[];
	/** Block IDs linked from the note itself with `[[#^id]]`. */
	linked: Set<string>;
}

/** Read the equations and same-note block links out of a note's text. */
export function readNoteEquations(text: string | LineSource): NoteEquations {
	const linked = new Set<string>();
	const src = typeof text === 'string' ? linesOf(text) : text;
	const equations = scanMathBlocks(src, 0, src.lineCount - 1, (prose) => {
		if (!prose.includes('#^')) return;
		for (const link of findBlockLinks(prose, true)) if (!link.path) linked.add(link.id);
	});
	return { equations, linked };
}

/**
 * Number the equations of `note` the way the index does.
 * `isReferencedElsewhere` covers links the text alone cannot resolve, such as links from other notes.
 */
export function numberNoteEquations(
	note: NoteEquations,
	isReferencedElsewhere: (id: string) => boolean = () => false,
): Map<string, EquationLabel> {
	return numberEquations(note.equations, (id) => note.linked.has(id) || isReferencedElsewhere(id));
}
