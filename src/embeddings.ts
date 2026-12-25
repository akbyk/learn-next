import { CONFIG } from "./config";
import { renamedPath } from "./learnPages";
import type { Suggestion } from "./prompt";
import type { DroppedTopic, RejectedTopic } from "./state";
import { noteBody } from "./text";
import type { NoteInfo, VaultPort } from "./vault";

const SHORT_CHARS = 300;
const FULL_CHARS = 4000;
const NOTES_PER_BATCH = 8;

export interface NoteVectors {
	path: string;
	mtime: number;
	short: number[]; // title and first lines, for the duplicate check
	full: number[]; // title and body, for related notes
}

/** The content of embeddings.json. Safe to delete, it will be rebuilt. */
export interface EmbeddingFile {
	model: string;
	notes: NoteVectors[];
}

export interface EmbeddingDeps {
	vault: VaultPort;
	embed: (texts: string[]) => Promise<number[][]>;
	/** Returns null if there is no usable file. */
	load: () => Promise<EmbeddingFile | null>;
	save: (file: EmbeddingFile) => Promise<void>;
	/** The stored vectors came from another model. Vectors kept elsewhere are outdated too. */
	onModelChange: () => Promise<void>;
}

/** Keeps two vectors per tech note up to date. */
export class EmbeddingStore {
	private notes = new Map<string, NoteVectors>();
	/** Updates run one after another, so a note is never embedded twice at once. */
	private queue: Promise<unknown> = Promise.resolve();

	constructor(private deps: EmbeddingDeps) {}

	async load(): Promise<void> {
		const file = await this.deps.load();
		if (!file) return;
		if (file.model !== CONFIG.embedModel) {
			await this.deps.onModelChange();
			return;
		}
		this.notes = new Map(file.notes.map((n) => [n.path, n]));
	}

	/** Embeds new and changed notes and forgets deleted ones. Fast if nothing changed. */
	update(): Promise<void> {
		const run = this.queue.then(() => this.runUpdate());
		this.queue = run.catch(() => {}); // a failed update must not block the next one
		return run;
	}

	/** Keeps the vectors when a note or folder is renamed. */
	renamed(oldPath: string, newPath: string): void {
		for (const entry of [...this.notes.values()]) {
			const path = renamedPath(entry.path, oldPath, newPath);
			if (path === entry.path) continue;
			this.notes.delete(entry.path);
			// The title is part of the embedded text. mtime 0 makes the next update redo it.
			this.notes.set(path, { ...entry, path, mtime: 0 });
		}
	}

	/** The notes closest to this one, from stored vectors only. Null if the note has none yet. */
	related(path: string, count: number): { path: string; score: number }[] | null {
		const open = this.notes.get(path);
		if (!open) return null;
		return [...this.notes.values()]
			.filter((n) => n.path !== path)
			.map((n) => ({ path: n.path, score: similarity(open.full, n.full) }))
			.sort((a, b) => b.score - a.score)
			.slice(0, count);
	}

	/** The most similar pairs by short vector, to help choose duplicateThreshold. */
	closestPairs(count: number): { a: string; b: string; score: number }[] {
		const notes = [...this.notes.values()];
		const pairs: { a: string; b: string; score: number }[] = [];
		notes.forEach((a, i) => {
			for (const b of notes.slice(i + 1)) {
				pairs.push({ a: a.path, b: b.path, score: similarity(a.short, b.short) });
			}
		});
		return pairs.sort((x, y) => y.score - x.score).slice(0, count);
	}

	/** What suggestions are compared with. */
	shortVectors(): { title: string; vector: number[] }[] {
		return [...this.notes.values()].map((n) => ({
			title: this.deps.vault.note(n.path)?.title ?? n.path,
			vector: n.short,
		}));
	}

	private async runUpdate(): Promise<void> {
		const { vault } = this.deps;
		// An empty list with the folder gone is a sync problem, not a reason to forget everything.
		if (!vault.techFolderExists()) return;
		const current = vault.techNotes();
		const paths = new Set(current.map((n) => n.path));
		let changed = false;
		for (const path of [...this.notes.keys()]) {
			if (!paths.has(path)) changed = this.notes.delete(path) || changed;
		}
		const outdated = current.filter((n) => this.notes.get(n.path)?.mtime !== n.mtime);
		for (let i = 0; i < outdated.length; i += NOTES_PER_BATCH) {
			await this.embedNotes(outdated.slice(i, i + NOTES_PER_BATCH));
			await this.save(); // after each batch, so an interrupted first run isn't lost
			changed = false;
		}
		if (changed) await this.save();
	}

	private async embedNotes(batch: NoteInfo[]): Promise<void> {
		const texts: string[] = [];
		const found: NoteInfo[] = [];
		for (const note of batch) {
			// Skip a note deleted since the list was made.
			if (!this.deps.vault.note(note.path)) continue;
			const body = noteBody(await this.deps.vault.read(note.path));
			texts.push(embeddingText(note.title, body.slice(0, SHORT_CHARS)));
			texts.push(embeddingText(note.title, body).slice(0, FULL_CHARS));
			found.push(note);
		}
		const vectors = await this.deps.embed(texts);
		found.forEach(({ path, mtime }, i) => {
			this.notes.set(path, {
				path,
				mtime,
				short: compact(vectors[2 * i]!),
				full: compact(vectors[2 * i + 1]!),
			});
		});
	}

	private save(): Promise<void> {
		return this.deps.save({ model: CONFIG.embedModel, notes: [...this.notes.values()] });
	}
}

/** Drops suggestions too close to a note, a rejected topic or an earlier suggestion. */
export async function dropDuplicates(
	topics: Suggestion[],
	rejected: RejectedTopic[],
	store: Pick<EmbeddingStore, "update" | "shortVectors">,
	embed: (texts: string[]) => Promise<number[][]>,
): Promise<{ topics: Suggestion[]; dropped: DroppedTopic[] }> {
	if (topics.length === 0) return { topics, dropped: [] };
	await store.update();

	// Rejected topics get their vector here, when the embedding model is needed anyway.
	const unembedded = rejected.filter((r) => r.vector === null);
	const vectors = await embed([...unembedded, ...topics].map((t) => embeddingText(t.title, t.summary)));
	unembedded.forEach((r, i) => (r.vector = compact(vectors[i]!)));

	const known = [
		...store.shortVectors().map((n) => ({ ...n, reason: "Too close to an existing note" })),
		...rejected.map((r) => ({ title: r.title, vector: r.vector!, reason: "Too close to a rejected topic" })),
	];
	const kept: Suggestion[] = [];
	const dropped: DroppedTopic[] = [];
	topics.forEach((topic, i) => {
		const vector = vectors[unembedded.length + i]!;
		let best = { title: "", reason: "", score: -1 };
		for (const other of known) {
			const score = similarity(vector, other.vector);
			if (score > best.score) best = { title: other.title, reason: other.reason, score };
		}
		if (best.score > CONFIG.duplicateThreshold) {
			dropped.push({ title: topic.title, reason: best.reason, match: best.title, score: best.score });
			return;
		}
		kept.push(topic);
		known.push({ title: topic.title, vector, reason: "Too close to another suggestion" });
	});
	return { topics: kept, dropped };
}

function embeddingText(title: string, body: string): string {
	return `${title}\n${body}`.trim();
}

/** Cosine similarity: 1 means the same direction. */
export function similarity(a: number[], b: number[]): number {
	let dot = 0;
	let lengthA = 0;
	let lengthB = 0;
	for (let i = 0; i < a.length; i++) {
		const x = a[i]!;
		const y = b[i] ?? 0;
		dot += x * y;
		lengthA += x * x;
		lengthB += y * y;
	}
	return lengthA && lengthB ? dot / Math.sqrt(lengthA * lengthB) : 0;
}

/** Five decimals are plenty and halve the size of the file. */
function compact(vector: number[]): number[] {
	return vector.map((x) => Math.round(x * 1e5) / 1e5);
}
