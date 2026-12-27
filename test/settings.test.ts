import { expect, it } from 'vitest';
import { DEFAULT_SETTINGS, isSettingKey, readSettings } from '../src/core/settings-model';

it('only accepts known keys and formats containing an equation number', () => {
	expect(isSettingKey('toString')).toBe(false);
	expect(isSettingKey('constructor')).toBe(false);
	expect(isSettingKey('otherNoteFormat')).toBe(true);
	expect(readSettings(null)).toEqual(DEFAULT_SETTINGS);
	expect(readSettings({ sameNoteFormat: 2, otherNoteFormat: '{note}' })).toEqual(DEFAULT_SETTINGS);
	expect(readSettings({ sameNoteFormat: 'Eq. {n}', unknown: 'ignored' })).toEqual({
		...DEFAULT_SETTINGS, sameNoteFormat: 'Eq. {n}',
	});
});
