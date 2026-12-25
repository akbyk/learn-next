import { CONFIG } from "./config";
import type { PromptInput, RecentNote } from "./prompt";
import { noteBody } from "./text";
import { parentFolder, type NoteInfo, type VaultPort } from "./vault";

const EXCERPT_CHARS = 400;

/** The notes to base suggestions on, most recently edited first. Learn pages don't count. */
export function pickRecent(notes: NoteInfo[], now: number): NoteInfo[] {
	const studied = notes.filter((n) => n.isLearn === false).sort((a, b) => b.mtime - a.mtime);
	const since = now - CONFIG.recentDays * 24 * 60 * 60 * 1000;
	const recent = studied.filter((n) => n.mtime >= since).slice(0, CONFIG.recentMax);
	return recent.length >= CONFIG.recentMin ? recent : studied.slice(0, CONFIG.recentFallback);
}

/** Collects everything the prompt needs from the vault. */
export async function collectInput(
	vault: VaultPort,
	now: number,
	rejectedTitles: string[],
	focus: string,
): Promise<PromptInput> {
	const notes = vault.techNotes().sort((a, b) => b.mtime - a.mtime);
	const recent: RecentNote[] = [];
	for (const note of pickRecent(notes, now)) {
		const excerpt = noteBody(await vault.read(note.path)).slice(0, EXCERPT_CHARS);
		recent.push({ title: note.title, path: note.path, folder: subject(note.path), excerpt });
	}
	return { recent, existing: notes.map((n) => ({ title: n.title, folder: subject(n.path) })), rejectedTitles, focus };
}

/** "Tech/Java/Arrays.md" is about "Java". */
function subject(path: string): string {
	return parentFolder(path).slice(CONFIG.techFolder.length + 1);
}
