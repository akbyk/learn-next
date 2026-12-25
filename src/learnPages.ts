import { CONFIG } from "./config";
import type { Kind, Suggestion } from "./prompt";
import type { LearnNextData, TrackedPage } from "./state";
import { cleanFilename, titleKey } from "./text";
import { baseName, isInFolder, parentFolder, type NoteInfo, type VaultPort } from "./vault";

/** How a tracked page looks in the vault right now. */
type PageStatus =
	| "active" // still tagged #learn
	| "finished" // the tag is gone
	| "missing" // the file is gone
	| "moved" // it's outside the tech folder
	| "unknown"; // not indexed yet

export interface CheckResult {
	/** Number of #learn pages, or null if the tech folder is missing. */
	count: number | null;
	/** False while a page's ending isn't confirmed, or pages look like they vanished in a sync problem. */
	settled: boolean;
	/** When to check again to confirm something, if nothing else happens first. */
	nextCheckAt: number | null;
	/** A page ended or was found at a new path, so Todoist may need an update. */
	pagesChanged: boolean;
}

export interface TrackerDeps {
	vault: VaultPort;
	data: LearnNextData;
	save: () => Promise<void>;
	now: () => number;
	/** Several pages vanished at once. Answers true if they were deleted on purpose. */
	askIfDeleted: (pages: TrackedPage[]) => Promise<boolean>;
	/** The tech folder itself is missing. */
	warnFolderMissing: () => void;
	/** Called when an answer to askIfDeleted means there is something new to check. */
	requestCheck: () => void;
}

/**
 * Follows the pages the plugin created. It always compares the stored pages with
 * the vault as it is now, so the same check works for live edits and at startup.
 */
export class PageTracker {
	/** Pages that seem to have ended, and since when. Confirmed after confirmDelayMs. */
	private waiting = new Map<string, { status: PageStatus; since: number }>();
	/** Missing pages Alaz was already asked about in this session. */
	private asked = new Set<string>();
	/** Missing pages Alaz said were deleted on purpose. */
	private confirmedDeleted = new Set<string>();
	private warnedFolder = false;

	constructor(private deps: TrackerDeps) {}

	/** Must not run twice at the same time. */
	async check(): Promise<CheckResult> {
		const { vault, data, now } = this.deps;

		if (!vault.techFolderExists()) {
			// Probably a sync problem or a renamed folder. Touch nothing.
			this.waiting.clear();
			if (!this.warnedFolder) this.deps.warnFolderMissing();
			this.warnedFolder = true;
			return { count: null, settled: false, nextCheckAt: null, pagesChanged: false };
		}
		this.warnedFolder = false;

		const statuses = new Map<string, PageStatus>();
		let pathsChanged = false;
		for (const page of data.pages) {
			const note = this.locate(page);
			if (note && note.path !== page.path) {
				page.path = note.path;
				pathsChanged = true;
			}
			statuses.set(page.id, statusOf(note));
		}
		if (pathsChanged) await this.deps.save();

		const missing = data.pages.filter((p) => statuses.get(p.id) === "missing");
		for (const id of [...this.asked]) {
			// It came back, so a later deletion is a new question.
			if (statuses.get(id) !== "missing") {
				this.asked.delete(id);
				this.confirmedDeleted.delete(id);
			}
		}
		const doubtful = missing.filter((p) => !this.confirmedDeleted.has(p.id));
		// One missing page is a deletion. Several at once look like a sync problem.
		const suspicious = doubtful.length > 1 || doubtful.some((p) => this.asked.has(p.id));

		const confirmed: { page: TrackedPage; status: PageStatus }[] = [];
		let nextCheckAt: number | null = null;
		let settled = true;
		for (const page of data.pages) {
			const status = statuses.get(page.id)!;
			if (status === "active") {
				this.waiting.delete(page.id);
				continue;
			}
			settled = false;
			if (status === "unknown") continue; // another check follows once it's indexed
			let wait = this.waiting.get(page.id);
			if (wait?.status !== status) {
				wait = { status, since: now() };
				this.waiting.set(page.id, wait);
			}
			const due = wait.since + CONFIG.confirmDelayMs;
			if (now() < due) {
				nextCheckAt = Math.min(nextCheckAt ?? due, due);
			} else if (status !== "missing" || !suspicious || this.confirmedDeleted.has(page.id)) {
				confirmed.push({ page, status });
			}
		}

		const overdue = doubtful.filter(
			(p) => now() >= this.waiting.get(p.id)!.since + CONFIG.confirmDelayMs,
		);
		if (suspicious && overdue.some((p) => !this.asked.has(p.id))) this.ask(doubtful);

		for (const { page, status } of confirmed) await this.end(page, status);
		if (confirmed.length > 0) {
			settled = data.pages.every((p) => statuses.get(p.id) === "active");
		}
		return {
			count: this.countLearnPages(),
			settled,
			nextCheckAt,
			pagesChanged: pathsChanged || confirmed.length > 0,
		};
	}

	/** All #learn pages in the tech folder, including the ones Alaz tagged by hand. */
	countLearnPages(): number {
		const tracked = new Set(this.deps.data.pages.map((p) => p.path));
		return this.deps.vault
			.techNotes()
			// A page we just created may not be indexed yet, but we know it has the tag.
			.filter((n) => n.isLearn ?? tracked.has(n.path)).length;
	}

	/**
	 * Follows a renamed note or folder. Safe to call more than once for the same rename.
	 * Returns whether a stored path changed.
	 */
	async renamed(oldPath: string, newPath: string): Promise<boolean> {
		const { data } = this.deps;
		let changed = false;
		const follow = (path: string): string => {
			const renamed = renamedPath(path, oldPath, newPath);
			if (renamed !== path) changed = true;
			return renamed;
		};
		for (const page of data.pages) {
			page.path = follow(page.path);
			page.source = follow(page.source);
		}
		for (const topic of data.pending?.topics ?? []) topic.sourcePath = follow(topic.sourcePath);
		if (changed) await this.deps.save();
		return changed;
	}

	/** Finds the page's note, also if it was moved while Obsidian was closed. */
	private locate(page: TrackedPage): NoteInfo | null {
		const note = this.deps.vault.note(page.path);
		// Another page may have taken over the path. No id is fine: it may be a half-typed edit.
		if (note && (note.learnId === null || note.learnId === page.id)) return note;
		return this.deps.vault.findByLearnId(page.id);
	}

	private ask(pages: TrackedPage[]): void {
		for (const page of pages) this.asked.add(page.id);
		// Not awaited: the answer may take minutes, or never come.
		void this.deps.askIfDeleted(pages).then((deleted) => {
			if (!deleted) return;
			for (const page of pages) {
				if (this.asked.has(page.id)) this.confirmedDeleted.add(page.id);
			}
			this.deps.requestCheck();
		});
	}

	private async end(page: TrackedPage, status: PageStatus): Promise<void> {
		const { data } = this.deps;
		if (status === "finished") await this.linkFromSource(page);
		if (status === "missing" && !data.rejected.some((r) => titleKey(r.title) === titleKey(page.title))) {
			// The file is gone, so this relies on what was stored when it was created.
			data.rejected.push({ title: page.title, summary: page.summary, vector: null });
		}
		if (data.todoist?.pageId === page.id) {
			data.todoist.end = status === "missing" ? "delete" : "complete";
		}
		data.pages = data.pages.filter((p) => p.id !== page.id);
		this.waiting.delete(page.id);
		this.asked.delete(page.id);
		this.confirmedDeleted.delete(page.id);
		await this.deps.save();
	}

	private async linkFromSource(page: TrackedPage): Promise<void> {
		const { vault } = this.deps;
		if (!vault.note(page.source)) return;
		try {
			const link = vault.linkText(page.path, page.source);
			await vault.editQuietly(page.source, (text) => addLearnedLink(text, link));
		} catch (error) {
			// The page is still finished, only the link is missing.
			console.error(`Learn Next: couldn't add a link to ${page.source}`, error);
		}
	}
}

/** Adds a link under "## Learned next", creating the section at the end if needed. */
export function addLearnedLink(text: string, link: string): string {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const lines = text.split(/\r?\n/);
	const heading = lines.findIndex((line) => /^## Learned next\s*$/i.test(line));
	if (heading === -1) {
		const body = text.trimEnd();
		return `${body}${body ? eol + eol : ""}## Learned next${eol}${eol}- [[${link}]]${eol}`;
	}
	const next = lines.findIndex((line, i) => i > heading && /^#{1,2} /.test(line));
	const sectionEnd = next === -1 ? lines.length : next;
	const section = lines.slice(heading, sectionEnd);
	if (section.some((line) => line.includes(`[[${link}]]`) || line.includes(`[[${link}|`))) return text;
	// Insert after the last line with text, so the list stays together.
	let last = sectionEnd - 1;
	while (lines[last]!.trim() === "") last--;
	lines.splice(last + 1, 0, ...(last === heading ? [""] : []), `- [[${link}]]`);
	if (lines[lines.length - 1] !== "") lines.push(""); // end the file with a newline
	return lines.join(eol);
}

function statusOf(note: NoteInfo | null): PageStatus {
	if (!note) return "missing";
	if (!isInFolder(note.path, CONFIG.techFolder)) return "moved";
	if (note.isLearn === null) return "unknown";
	return note.isLearn ? "active" : "finished";
}

/** The new path of a note, if it or one of its parent folders was renamed. */
export function renamedPath(path: string, oldPath: string, newPath: string): string {
	if (path === oldPath) return newPath;
	if (path.startsWith(oldPath + "/")) return newPath + path.slice(oldPath.length);
	return path;
}

const WHY: Record<Kind, string> = {
	close: "Close to",
	deeper: "Goes deeper than",
	wildcard: "A wildcard, inspired by",
};

/** The starter page for a topic. */
export function pageContent(topic: Suggestion, id: string, sourceLink: string, date: string): string {
	const docs = `https://duckduckgo.com/?q=${encodeURIComponent(`${topic.title} official documentation`)}`;
	return `---
tags: [learn]
learn-id: ${id}
learn-source: ${JSON.stringify(`[[${sourceLink}]]`)}
learn-kind: ${topic.kind}
learn-created: ${date}
---

# ${topic.title}

> **Why:** ${WHY[topic.kind]} [[${sourceLink}]]. ${topic.reason}
> **Docs:** ${docs}

**Question:** ${topic.question}

`;
}

/** Creates and tracks a page per topic. Existing files are never touched, only reported. */
export async function createPages(
	topics: Suggestion[],
	deps: { vault: VaultPort; data: LearnNextData; save: () => Promise<void>; now: () => number; newId: () => string },
): Promise<{ created: TrackedPage[]; failed: { title: string; error: string }[] }> {
	const { vault, data } = deps;
	const created: TrackedPage[] = [];
	const failed: { title: string; error: string }[] = [];
	for (const topic of topics) {
		// Next to the source note, so the page lands in the right subject folder.
		const sourceFolder = parentFolder(topic.sourcePath);
		const usable = isInFolder(`${sourceFolder}/`, CONFIG.techFolder) && vault.folderExists(sourceFolder);
		const path = `${usable ? sourceFolder : CONFIG.techFolder}/${cleanFilename(topic.title)}.md`;
		const id = deps.newId();
		const now = new Date(deps.now());
		// The source may have been deleted since the refill. Then the link is just unresolved.
		const sourceLink = vault.note(topic.sourcePath)
			? vault.linkText(topic.sourcePath, path)
			: baseName(topic.sourcePath);
		try {
			await vault.create(path, pageContent(topic, id, sourceLink, localDate(now)));
		} catch (error) {
			failed.push({ title: topic.title, error: error instanceof Error ? error.message : String(error) });
			continue;
		}
		const page: TrackedPage = {
			id,
			path,
			title: topic.title,
			summary: topic.summary,
			source: topic.sourcePath,
			created: now.toISOString(),
		};
		data.pages.push(page);
		created.push(page);
		await deps.save();
	}
	return { created, failed };
}

function localDate(date: Date): string {
	const pad = (n: number): string => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
