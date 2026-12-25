import { Notice, Plugin, requestUrl } from "obsidian";
import { CONFIG } from "./config";
import { dropDuplicates, EmbeddingStore, type EmbeddingFile } from "./embeddings";
import { createPages, PageTracker } from "./learnPages";
import { askInNotice, clickableNotice } from "./notices";
import { ObsidianVault } from "./obsidianVault";
import { Ollama, type Http } from "./ollama";
import { PreviewModal } from "./previewModal";
import type { Suggestion } from "./prompt";
import { RELATED_VIEW, RelatedView } from "./relatedView";
import { Refiller } from "./refill";
import { LearnNextSettingTab } from "./settings";
import { parseData, type LearnNextData, type PendingRefill } from "./state";
import { TodoistSync } from "./todoist";
import { isInFolder } from "./vault";

/** requestUrl isn't bound by CORS, unlike fetch. throw: false gives us the error text. */
const http: Http = async (request) => {
	const response = await requestUrl({ ...request, throw: false });
	return { status: response.status, text: response.text };
};

export default class LearnNextPlugin extends Plugin {
	data!: LearnNextData;
	private vault!: ObsidianVault;
	private tracker!: PageTracker;
	private refiller!: Refiller;
	private ollama = new Ollama(http);
	private embeddings!: EmbeddingStore;
	private embedTimer: number | null = null;
	private todoist!: TodoistSync;
	private statusBar!: HTMLElement;
	private readyNotice: Notice | null = null;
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

		const embed = (texts: string[]): Promise<number[][]> => this.ollama.embed(texts);
		this.embeddings = new EmbeddingStore({
			vault: this.vault,
			embed,
			load: () => this.loadEmbeddings(),
			save: (file) => this.app.vault.adapter.write(this.embeddingsPath(), JSON.stringify(file)),
			onModelChange: async () => {
				for (const topic of this.data.rejected) topic.vector = null;
				await this.save();
			},
		});
		this.refiller = new Refiller({
			vault: this.vault,
			data: this.data,
			save: () => this.save(),
			now: () => Date.now(),
			generate: (prompt, schema) => this.ollama.generate(prompt, schema),
			dropDuplicates: (topics) =>
				dropDuplicates(topics, this.data.rejected, this.embeddings, embed),
			notifyReady: (pending) => this.notifyReady(pending),
			notifyError: (message) => new Notice(`Learn Next: ${message}`, 10_000),
			onChange: () => this.updateStatusBar(),
		});

		this.todoist = new TodoistSync({
			http,
			data: this.data,
			save: () => this.save(),
			vaultName: this.app.vault.getName(),
			notify: (message) => new Notice(`Learn Next: ${message}`, 10_000),
		});

		this.addSettingTab(new LearnNextSettingTab(this.app, this));
		this.addCommand({
			id: "refill-now",
			name: "Refill now",
			callback: () => void this.refiller.run(true),
		});
		this.addCommand({
			id: "show-closest-notes",
			name: "Show closest notes",
			callback: () => void this.logClosestNotes(),
		});
		this.registerView(
			RELATED_VIEW,
			(leaf) =>
				new RelatedView(leaf, {
					vault: this.vault,
					embeddings: this.embeddings,
					techFolder: CONFIG.techFolder,
				}),
		);
		this.addCommand({
			id: "open-related-notes",
			name: "Open related notes",
			callback: () => void this.app.workspace.ensureSideLeaf(RELATED_VIEW, "right", { active: true, reveal: true }),
		});

		this.statusBar = this.addStatusBarItem();
		this.statusBar.addClass("mod-clickable");
		this.registerDomEvent(this.statusBar, "click", () => this.openPreview());
		this.updateStatusBar();

		this.register(() => {
			this.readyNotice?.hide();
			if (this.checkTimer !== null) window.clearTimeout(this.checkTimer);
			if (this.embedTimer !== null) window.clearTimeout(this.embedTimer);
		});
		// Before the layout is ready, Obsidian fires a "create" event for every existing file.
		this.app.workspace.onLayoutReady(() => this.watchVault());
	}

	async save(): Promise<void> {
		await this.saveData(this.data);
	}

	private notifyReady(pending: PendingRefill): void {
		const count = pending.topics.length;
		const text = count > 0
			? `Learn Next: ${count} new topic${count === 1 ? "" : "s"} ready. Click to choose.`
			: "Learn Next: every suggestion was dropped. Click to see why.";
		// A refill can take 10 minutes, so the notice waits for Alaz. Only show the latest one.
		this.readyNotice?.hide();
		this.readyNotice = clickableNotice(text, () => this.openPreview());
	}

	private updateStatusBar(): void {
		const { pending } = this.data;
		let text = "";
		if (this.refiller.running) text = "Finding topics…";
		else if (pending) text = pending.topics.length > 0 ? `${pending.topics.length} topics ready` : "No new topics";
		this.statusBar.setText(text);
		this.statusBar.toggle(text !== "");
	}

	private openPreview(): void {
		const { pending } = this.data;
		if (!pending || this.refiller.running) return;
		this.readyNotice?.hide(); // also when opened from the status bar
		this.readyNotice = null;
		new PreviewModal(this.app, pending, {
			create: (topics) => this.createPages(pending, topics),
			closed: async () => {
				// Nothing left to choose from, so clear the status bar once it was seen.
				if (pending.topics.length === 0) await this.clearPending(pending);
			},
		}).open();
	}

	private async createPages(pending: PendingRefill, topics: Suggestion[]): Promise<void> {
		const { created, failed } = await createPages(topics, {
			vault: this.vault,
			data: this.data,
			save: () => this.save(),
			now: () => Date.now(),
			newId: () => crypto.randomUUID(),
		});
		for (const { title, error } of failed) new Notice(`Learn Next: couldn't create "${title}". ${error}`, 10_000);
		// If nothing could be created, keep the suggestions so they can be tried again.
		if (created.length > 0) await this.clearPending(pending);
		this.requestCheck();
		this.syncTodoist();
	}

	/** Not awaited anywhere: Todoist must never hold up the Obsidian side. */
	syncTodoist(): void {
		void this.todoist.sync();
	}

	private async clearPending(pending: PendingRefill): Promise<void> {
		// A newer refill may have replaced them while the preview was open.
		if (this.data.pending !== pending) return;
		this.data.pending = null;
		await this.save();
		this.updateStatusBar();
	}

	private embeddingsPath(): string {
		return `${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/embeddings.json`;
	}

	private async loadEmbeddings(): Promise<EmbeddingFile | null> {
		const { adapter } = this.app.vault;
		if (!(await adapter.exists(this.embeddingsPath()))) return null;
		try {
			return JSON.parse(await adapter.read(this.embeddingsPath())) as EmbeddingFile;
		} catch (error) {
			console.warn("Learn Next: embeddings.json is unreadable and will be rebuilt", error);
			return null;
		}
	}

	/** Embeds changed notes once Alaz has stopped editing for a while. */
	private scheduleEmbedding(): void {
		if (this.embedTimer !== null) window.clearTimeout(this.embedTimer);
		this.embedTimer = window.setTimeout(() => {
			this.embedTimer = null;
			void this.updateEmbeddings();
		}, CONFIG.embedDebounceMs);
	}

	private async updateEmbeddings(): Promise<void> {
		try {
			await this.embeddings.update();
		} catch (error) {
			// Ollama is often off, and the next edit or refill catches up. Not worth a notice.
			console.debug("Learn Next: notes not embedded yet", error);
		}
		this.refreshRelated();
	}

	private refreshRelated(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(RELATED_VIEW)) {
			// Obsidian loads background tabs lazily, so the view may still be a placeholder.
			if (leaf.view instanceof RelatedView) leaf.view.refresh();
		}
	}

	private async logClosestNotes(): Promise<void> {
		try {
			await this.embeddings.update();
		} catch (error) {
			new Notice(`Learn Next: ${error instanceof Error ? error.message : String(error)} Using stored scores.`);
		}
		console.table(
			this.embeddings.closestPairs(20).map(({ a, b, score }) => ({ score: score.toFixed(3), a, b })),
		);
		new Notice("Learn Next: the closest notes are in the developer console (Ctrl+Shift+I).");
	}

	private watchVault(): void {
		const { vault, metadataCache } = this.app;
		this.registerEvent(vault.on("create", (file) => this.onVaultChange(file.path)));
		this.registerEvent(vault.on("delete", (file) => this.onVaultChange(file.path)));
		this.registerEvent(
			vault.on("rename", (file, oldPath) => {
				this.embeddings.renamed(oldPath, file.path);
				if (isInFolder(oldPath, CONFIG.techFolder)) this.scheduleEmbedding();
				this.onVaultChange(file.path);
				void this.tracker.renamed(oldPath, file.path).then((changed) => {
					if (changed) this.syncTodoist();
				});
			}),
		);
		// Tags are read from the metadata cache, which updates shortly after the file does.
		this.registerEvent(metadataCache.on("changed", (file) => this.onVaultChange(file.path)));

		// At startup, wait until every note is indexed. "resolved" has already
		// fired if the plugin is enabled later, so look at the cache first.
		const startWhenIndexed = (): void => {
			if (this.ready || !this.vault.isIndexed()) return;
			this.ready = true;
			this.requestCheck();
			this.syncTodoist();
			void this.embeddings.load().then(() => {
				this.refreshRelated();
				return this.updateEmbeddings();
			});
		};
		this.registerEvent(metadataCache.on("resolved", startWhenIndexed));
		startWhenIndexed();
	}

	private onVaultChange(path: string): void {
		this.requestCheck();
		if (this.ready && isInFolder(path, CONFIG.techFolder)) this.scheduleEmbedding();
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
			if (result.pagesChanged) this.syncTodoist();
			const times = [result.nextCheckAt, this.refiller.onCheck(result)].filter((t) => t !== null);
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
