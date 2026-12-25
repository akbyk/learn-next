/**
 * What the plugin needs from the vault, without importing Obsidian.
 * obsidianVault.ts implements it for real, tests/fakeVault.ts in memory.
 */
export interface NoteInfo {
	path: string;
	/** The filename, or the original title if the filename is a cleaned version of the heading. */
	title: string;
	mtime: number;
	/** null while Obsidian hasn't indexed the note yet, so we can't tell. */
	isLearn: boolean | null;
	learnId: string | null;
}

export interface VaultPort {
	techFolderExists(): boolean;
	folderExists(path: string): boolean;
	/** All markdown notes in the tech folder, including subfolders. */
	techNotes(): NoteInfo[];
	/** One note anywhere in the vault. */
	note(path: string): NoteInfo | null;
	/** Looks through the whole vault for a page with this learn-id. */
	findByLearnId(id: string): NoteInfo | null;
	read(path: string): Promise<string>;
	/** Throws if the file already exists. */
	create(path: string, content: string): Promise<void>;
	/** Changes a note but keeps its modification time, so it doesn't look recently studied. */
	editQuietly(path: string, change: (text: string) => string): Promise<void>;
	/** Link text for [[...]]: the short name when unique, otherwise the path. */
	linkText(path: string, fromPath: string): string;
}

export function isInFolder(path: string, folder: string): boolean {
	return path.startsWith(folder + "/");
}

/** The folder a note is in, without a slash at the end. */
export function parentFolder(path: string): string {
	return path.slice(0, Math.max(0, path.lastIndexOf("/")));
}

export function baseName(path: string): string {
	return path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
}
