import { validateTemplate } from './format';

export interface EquationRefsSettings {
	sameNoteFormat: string;
	otherNoteFormat: string;
}

export const DEFAULT_SETTINGS: EquationRefsSettings = {
	sameNoteFormat: '({n})',
	otherNoteFormat: '{note} ({n})',
};

/** Merge saved data over the defaults, dropping anything malformed. */
export function readSettings(data: unknown): EquationRefsSettings {
	const settings = { ...DEFAULT_SETTINGS };
	if (typeof data !== 'object' || data === null) return settings;
	const saved = data as Partial<Record<keyof EquationRefsSettings, unknown>>;
	for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof EquationRefsSettings)[]) {
		const value = saved[key];
		if (typeof value === 'string' && !validateTemplate(value)) settings[key] = value;
	}
	return settings;
}

export function isSettingKey(key: string): key is keyof EquationRefsSettings {
	return Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key);
}
