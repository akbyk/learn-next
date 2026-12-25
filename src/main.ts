import { Notice, Plugin } from "obsidian";
import { CONFIG } from "./config";
import { PageTracker } from "./learnPages";
import { askInNotice } from "./notices";
import { ObsidianVault } from "./obsidianVault";
import { RefillTrigger } from "./refill";
import { parseData, type LearnNextData } from "./state";

export default class LearnNextPlugin extends Plugin {
	data!: LearnNextData;
	private vault!: ObsidianVault;
	private tracker!: PageTracker;
	private trigger = new RefillTrigger();
	private ready = false;
	private checkTimer: number | null = null;
	private checking = false;
	private checkAgain = false;

	async onload(): Promise<void> {
		this.data = parseData(await this.loadData());
		this.vault = new ObsidianVault(this.app, CONFIG.techFolder);
		this.tracker = new PageTracker({
			vault: this.vault,
			data: this.data,
			save: () => this.save(),
			now: () => Date.now(),
			askIfDeleted: (pages) =>
				askInNotice(
					`Learn Next: ${pages.length} learn pages disappeared at once: ` +
						`${pages.map((p) => p.title).join(", ")}. Did you delete them on purpose?`,
					"Yes, don't suggest them again",
					"No, keep tracking",
				),
			warnFolderMissing: () => {
				new Notice(`Learn Next: the "${CONFIG.techFolder}" folder is missing. Nothing was changed.`);
			},
			requestCheck: () => this.requestCheck(),
		});

		this.register(() => {
			if (this.checkTimer !== null) window.clearTimeout(this.checkTimer);
		});
		// Before the layout is ready, Obsidian fires a "create" event for every existing file.
		this.app.workspace.onLayoutReady(() => this.watchVault());
	}

	async save(): Promise<void> {
		await this.saveData(this.data);
	}

	private watchVault(): void {
		const { vault, metadataCache } = this.app;
		this.registerEvent(vault.on("create", () => this.requestCheck()));
		this.registerEvent(vault.on("delete", () => this.requestCheck()));
		this.registerEvent(
			vault.on("rename", (file, oldPath) => {
				void this.tracker.renamed(oldPath, file.path).then(() => this.requestCheck());
			}),
		);
		// Tags are read from the metadata cache, which updates shortly after the file does.
		this.registerEvent(metadataCache.on("changed", () => this.requestCheck()));

		// At startup, wait until every note is indexed. "resolved" has already
		// fired if the plugin is enabled later, so look at the cache first.
		const startWhenIndexed = (): void => {
			if (this.ready || !this.vault.isIndexed()) return;
			this.ready = true;
			this.requestCheck();
		};
		this.registerEvent(metadataCache.on("resolved", startWhenIndexed));
		startWhenIndexed();
	}

	/** Runs a check soon. Many events in a row lead to one check. */
	private requestCheck(delayMs = 500): void {
		if (!this.ready) return;
		if (this.checkTimer !== null) window.clearTimeout(this.checkTimer);
		this.checkTimer = window.setTimeout(() => {
			this.checkTimer = null;
			void this.runCheck();
		}, delayMs);
	}

	private async runCheck(): Promise<void> {
		if (this.checking) {
			this.checkAgain = true;
			return;
		}
		this.checking = true;
		try {
			const result = await this.tracker.check();
			const refill = this.trigger.decide(result, Date.now());
			if (refill.due) new Notice("Learn Next: no learn pages left, a refill is due.");

			const times = [result.nextCheckAt, refill.nextCheckAt].filter((t) => t !== null);
			// Keep an earlier check that an event asked for in the meantime.
			if (times.length > 0 && this.checkTimer === null) {
				this.requestCheck(Math.max(0, Math.min(...times) - Date.now()) + 50);
			}
		} catch (error) {
			console.error("Learn Next: check failed", error);
		} finally {
			this.checking = false;
			if (this.checkAgain) {
				this.checkAgain = false;
				this.requestCheck();
			}
		}
	}
}
