import { App, PluginSettingTab, SettingDefinitionItem } from 'obsidian';
import { validateTemplate } from './core/format';
import { DEFAULT_SETTINGS, isSettingKey } from './core/settings-model';
import type EquationRefsPlugin from './main';

export class EquationRefsSettingTab extends PluginSettingTab {
	constructor(app: App, private readonly owner: EquationRefsPlugin) {
		super(app, owner);
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [
			{
				name: 'Same-note reference format',
				desc: 'How a link to an equation in the same note is shown. {n} is the equation number.',
				control: {
					type: 'text',
					key: 'sameNoteFormat',
					defaultValue: DEFAULT_SETTINGS.sameNoteFormat,
					placeholder: DEFAULT_SETTINGS.sameNoteFormat,
					validate: validateTemplate,
				},
			},
			{
				name: 'Other-note reference format',
				desc: 'How a link to an equation in another note is shown. {n} is the equation number and {note} is the note name.',
				control: {
					type: 'text',
					key: 'otherNoteFormat',
					defaultValue: DEFAULT_SETTINGS.otherNoteFormat,
					placeholder: DEFAULT_SETTINGS.otherNoteFormat,
					validate: validateTemplate,
				},
			},
		];
	}

	getControlValue(key: string): unknown {
		return isSettingKey(key) ? this.owner.settings[key] : undefined;
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		if (!isSettingKey(key) || typeof value !== 'string' || validateTemplate(value)) return;
		this.owner.settings[key] = value;
		await this.owner.saveSettings();
	}
}
