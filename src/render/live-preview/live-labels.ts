/**
 * Equation labels for the note open in an editor, falling back to the live buffer
 * while the metadata cache has not caught up with an edit.
 */

import { Text } from '@codemirror/state';
import { normalizeBlockId } from '../../core/links';
import { NoteEquations, numberNoteEquations, readNoteEquations } from '../../core/live-numbering';
import { EquationLabel } from '../../core/numbering';
import type EquationRefsPlugin from '../../main';

interface Scan {
	note: NoteEquations;
	labels?: Map<string, EquationLabel>;
	version?: number;
	path?: string;
}

const scans = new WeakMap<Text, Scan>();

/** CodeMirror replaces the immutable Text on edit. Widgets and links share this scan. */
export function scanDoc(doc: Text): Scan {
	let scan = scans.get(doc);
	if (!scan) {
		scan = { note: readNoteEquations({ lineCount: doc.lines, line: (i) => doc.line(i + 1).text }) };
		scans.set(doc, scan);
	}
	return scan;
}

export function labelInDoc(plugin: EquationRefsPlugin, path: string, doc: Text, id: string): EquationLabel | undefined {
	const scan = scanDoc(doc);
	if (!scan.labels || scan.version !== plugin.numbers.version || scan.path !== path) {
		scan.labels = numberNoteEquations(scan.note, (other) => plugin.numbers.isReferenced(path, other));
		scan.version = plugin.numbers.version;
		scan.path = path;
	}
	return scan.labels.get(normalizeBlockId(id));
}
