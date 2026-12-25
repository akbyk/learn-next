import { ItemView, Keymap, MarkdownView, Notice, type WorkspaceLeaf } from "obsidian";
import type { EmbeddingStore } from "./embeddings";
import { isInFolder, type VaultPort } from "./vault";

export const RELATED_VIEW = "learn-next-related";
const COUNT = 5;

/** Sidebar with the notes closest to the open one. Uses stored vectors only, never a model. */
export class RelatedView extends ItemView {
	// Tells Obsidian to open notes in the main area, not in place of this view.
	navigation = false;

	constructor(
		leaf: WorkspaceLeaf,
		private deps: { vault: VaultPort; embeddings: EmbeddingStore; techFolder: string },
	) {
		super(leaf);
	}

	getViewType(): string {
		return RELATED_VIEW;
	}

	getDisplayText(): string {
		return "Related notes";
	}

	getIcon(): string {
		return "waypoints";
	}

	async onOpen(): Promise<void> {
		this.registerEvent(this.app.workspace.on("file-open", () => this.refresh()));
		this.refresh();
	}

	refresh(): void {
		const { contentEl } = this;
		const { vault, embeddings, techFolder } = this.deps;
		contentEl.empty();
		const empty = (text: string): void => {
			contentEl.createDiv({ cls: "pane-empty", text });
		};

		// Stays the last opened note while this sidebar itself has the focus.
		const open = this.app.workspace.getActiveFile();
		if (!open) return empty("No note open.");
		if (!isInFolder(open.path, techFolder)) return empty(`Only notes in "${techFolder}" have related notes.`);
		const related = embeddings.related(open.path, COUNT);
		if (!related) return empty("Not ready yet. It appears shortly after you stop editing, if Ollama is running.");
		if (related.length === 0) return empty("No other notes yet.");

		const list = contentEl.createEl("ul", { cls: "learn-next-related" });
		for (const { path } of related) {
			const note = vault.note(path);
			if (!note) continue; // deleted a moment ago
			const item = list.createEl("li");
			const link = item.createEl("a", { text: note.title, href: "#" });
			if (note.isLearn) item.createSpan({ cls: "tag", text: "#learn" });
			link.addEventListener("click", (event) => {
				event.preventDefault();
				if (Keymap.isModifier(event, "Mod")) this.insertLink(path);
				else void this.app.workspace.openLinkText(path, open.path);
			});
		}
	}

	private insertLink(path: string): void {
		// The click moved the focus here, so look for the last used note in the main area.
		const view = this.app.workspace.getMostRecentLeaf()?.view;
		if (!(view instanceof MarkdownView) || !view.file || view.getMode() !== "source") {
			new Notice("Learn Next: open a note in editing mode to insert a link.");
			return;
		}
		view.editor.replaceSelection(`[[${this.deps.vault.linkText(path, view.file.path)}]]`);
		view.editor.focus();
	}
}
