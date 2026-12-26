import { Text } from '@codemirror/state';
import { expect, it, vi } from 'vitest';
import type EquationRefsPlugin from '../src/main';
import { labelInDoc, scanDoc } from '../src/render/live-preview/live-labels';

it('shares label computation across widgets until references or text change', () => {
	const doc = Text.of(['$$ x $$ ^First', '$$ y $$ ^Next', 'See [[#^next]].']);
	const numbers = { isReferenced: vi.fn(() => false), version: 0 };
	const plugin = { numbers } as unknown as EquationRefsPlugin;
	expect(scanDoc(doc)).toBe(scanDoc(doc));
	expect(labelInDoc(plugin, 'A', doc, 'NEXT')?.text).toBe('1');
	expect(labelInDoc(plugin, 'A', doc, 'First')).toBeUndefined();
	expect(numbers.isReferenced).toHaveBeenCalledTimes(1);
	numbers.isReferenced.mockReturnValue(true);
	numbers.version++;
	expect(labelInDoc(plugin, 'A', doc, 'next')?.text).toBe('2');
	expect(labelInDoc(plugin, 'A', Text.of(['$$ x $$ ^Next']), 'next')?.text).toBe('1');
});
