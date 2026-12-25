import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { noteTitle, stripFrontmatter } from "../src/text";
import { baseName, isInFolder, type NoteInfo, type VaultPort } from "../src/vault";

/** In-memory vault. It reads tags from the text, like Obsidian's metadata cache. */
export class FakeVault implements VaultPort {
	files = new Map<string, { text: string; mtime: number }>();
	/** Paths Obsidian "hasn't indexed yet". */
	unindexed = new Set<string>();
	folderMissing = false;
	/** Used as mtime for created files. */
	now = 0;

	techFolderExists = (): boolean => !this.folderMissing;

	folderExists = (path: string): boolean =>
		[...this.files.keys()].some((p) => isInFolder(p, path));

	put(path: string, text: string, mtime = this.now): void {
		this.files.set(path, { text, mtime });
	}

	text(path: string): string {
		const file = this.files.get(path);
		if (!file) throw new Error(`Note not found: ${path}`);
		return file.text;
	}

	move(from: string, to: string): void {
		const file = this.files.get(from)!;
		this.files.delete(from);
		this.files.set(to, file);
	}

	techNotes(): NoteInfo[] {
		return [...this.files.keys()].filter((p) => isInFolder(p, "Tech")).map((p) => this.note(p)!);
	}

	note(path: string): NoteInfo | null {
		const file = this.files.get(path);
		if (!file) return null;
		const body = stripFrontmatter(file.text);
		const front = file.text.slice(0, file.text.length - body.length);
		const tags = /^tags: \[(.*)\]/m.exec(front)?.[1]?.split(",").map((t) => t.trim()) ?? [];
		const indexed = !this.unindexed.has(path);
		return {
			path,
			title: noteTitle(baseName(path), indexed ? /^# (.+)$/m.exec(body)?.[1] : null),
			mtime: file.mtime,
			isLearn: indexed ? tags.includes("learn") || /(^|\s)#learn\b/.test(body) : null,
			learnId: indexed ? (/^learn-id: (.+)$/m.exec(front)?.[1] ?? null) : null,
		};
	}

	findByLearnId(id: string): NoteInfo | null {
		for (const path of this.files.keys()) {
			const note = this.note(path)!;
			if (note.learnId === id) return note;
		}
		return null;
	}

	read = async (path: string): Promise<string> => this.text(path);

	async create(path: string, content: string): Promise<void> {
		if (this.files.has(path)) throw new Error("File already exists.");
		this.put(path, content);
	}

	async editQuietly(path: string, change: (text: string) => string): Promise<void> {
		this.files.set(path, { text: change(this.text(path)), mtime: this.files.get(path)!.mtime });
	}

	linkText = (path: string): string => baseName(path);
}

/** The fixture notes, each edited one hour before the previous one. */
export function fixtureVault(now: number): FakeVault {
	const vault = new FakeVault();
	vault.now = now;
	const dir = join(process.cwd(), "tests/fixtures/Tech");
	const names = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((n) => n.endsWith(".md"));
	names.map((n) => n.replace(/\\/g, "/")).sort().forEach((name, i) => {
		vault.put(`Tech/${name}`, readFileSync(join(dir, name), "utf8"), now - i * 3_600_000);
	});
	return vault;
}
