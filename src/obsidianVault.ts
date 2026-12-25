import { getAllTags, TFile, TFolder, type App } from "obsidian";
import { noteTitle } from "./text";
import { isInFolder, type NoteInfo, type VaultPort } from "./vault";

/** The real vault, behind the small interface the rest of the plugin uses. */
export class ObsidianVault implements VaultPort {
	constructor(private app: App, private techFolder: string) {}

	techFolderExists(): boolean {
		return this.folderExists(this.techFolder);
	}

	folderExists(path: string): boolean {
		return this.app.vault.getAbstractFileByPath(path) instanceof TFolder;
	}

	techNotes(): NoteInfo[] {
		return this.app.vault
			.getMarkdownFiles()
			.filter((file) => isInFolder(file.path, this.techFolder))
			.map((file) => this.info(file));
	}

	note(path: string): NoteInfo | null {
		const file = this.app.vault.getAbstractFileByPath(path);
		return file instanceof TFile ? this.info(file) : null;
	}

	findByLearnId(id: string): NoteInfo | null {
		for (const file of this.app.vault.getMarkdownFiles()) {
			const info = this.info(file);
			if (info.learnId === id) return info;
		}
		return null;
	}

	/** True once Obsidian has read every note, so a missing tag really is missing. */
	isIndexed(): boolean {
		return this.app.vault
			.getMarkdownFiles()
			.every((file) => file.stat.size === 0 || this.app.metadataCache.getFileCache(file) !== null);
	}

	async read(path: string): Promise<string> {
		return this.app.vault.cachedRead(this.file(path));
	}

	async create(path: string, content: string): Promise<void> {
		await this.app.vault.create(path, content);
	}

	async editQuietly(path: string, change: (text: string) => string): Promise<void> {
		const file = this.file(path);
		// Without an explicit mtime, Obsidian would stamp the note with the current time.
		await this.app.vault.process(file, change, { ctime: file.stat.ctime, mtime: file.stat.mtime });
	}

	linkText(path: string, fromPath: string): string {
		return this.app.metadataCache.fileToLinktext(this.file(path), fromPath, true);
	}

	private file(path: string): TFile {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) throw new Error(`Note not found: ${path}`);
		return file;
	}

	private info(file: TFile): NoteInfo {
		// The cache is filled a moment after a file is created or changed, so it can be null.
		const cache = this.app.metadataCache.getFileCache(file);
		const learnId: unknown = cache?.frontmatter?.["learn-id"];
		const heading = cache?.headings?.find((h) => h.level === 1)?.heading;
		return {
			path: file.path,
			title: noteTitle(file.basename, heading),
			mtime: file.stat.mtime,
			// getAllTags covers both frontmatter and inline tags, each with a leading #.
			isLearn: cache
				? (getAllTags(cache) ?? []).some((tag) => tag.toLowerCase() === "#learn")
				: file.stat.size === 0 ? false : null,
			learnId: typeof learnId === "string" ? learnId : null,
		};
	}
}
