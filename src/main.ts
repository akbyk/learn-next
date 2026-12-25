import { Notice, Plugin } from "obsidian";
import { CONFIG } from "./config";
import { ObsidianVault } from "./obsidianVault";

export default class LearnNextPlugin extends Plugin {
	private vault!: ObsidianVault;

	async onload(): Promise<void> {
		this.vault = new ObsidianVault(this.app, CONFIG.techFolder);

		this.addCommand({
			id: "count-learn-pages",
			name: "Count learn pages",
			callback: () => {
				const count = this.vault.techNotes().filter((note) => note.isLearn).length;
				new Notice(`Learn Next: ${count} learn page(s) in ${CONFIG.techFolder}.`);
			},
		});
	}
}
