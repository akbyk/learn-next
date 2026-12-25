import { PluginSettingTab, Setting, type App } from "obsidian";
import type LearnNextPlugin from "./main";

export class LearnNextSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: LearnNextPlugin) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl, plugin } = this;
		const { settings } = plugin.data;
		containerEl.empty();

		new Setting(containerEl)
			.setName("Todoist token")
			.setDesc("Leave empty to skip Todoist. Stored as plain text in this plugin's data.json.")
			.addText((text) => {
				text.inputEl.type = "password";
				text.setValue(settings.todoistToken).onChange(async (value) => {
					settings.todoistToken = value.trim();
					await plugin.save();
				});
			});

		new Setting(containerEl)
			.setName("Focus this month")
			.setDesc("Optional. New topics will lean towards this.")
			.addText((text) => {
				text.setPlaceholder("Databases").setValue(settings.focus).onChange(async (value) => {
					settings.focus = value;
					await plugin.save();
				});
			});
	}

	/** Called when the tab closes. A new token takes effect right away. */
	hide(): void {
		super.hide();
		this.plugin.syncTodoist();
	}
}
