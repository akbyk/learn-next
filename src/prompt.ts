import type { DroppedTopic } from "./state";
import { titleKey } from "./text";

export const KINDS = ["close", "deeper", "wildcard"] as const;
export type Kind = (typeof KINDS)[number];

/** The kinds of the 8 topics, in order. */
const MIX: Kind[] = [
	...Array<Kind>(5).fill("close"),
	...Array<Kind>(2).fill("deeper"),
	"wildcard",
];

export interface Suggestion {
	title: string;
	kind: Kind;
	source: string; // title of a recent note
	sourcePath: string; // its path, filled in by the plugin
	summary: string;
	reason: string;
	question: string;
}

export interface RecentNote {
	title: string;
	path: string;
	/** Folder inside the tech folder, like "Java" or "Systems/OS". Empty at the top level. */
	folder: string;
	excerpt: string;
}

/** How the model sees a note. The folder tells "Java/Arrays" from "JavaScript/Arrays". */
function label(note: { title: string; folder: string }): string {
	return note.folder ? `${note.folder}/${note.title}` : note.title;
}

export interface PromptInput {
	recent: RecentNote[];
	/** All notes in the tech folder, most recently edited first. */
	existing: { title: string; folder: string }[];
	rejectedTitles: string[];
	focus: string;
}

// Room for the titles in the 8192-token context. Anything cut off is still caught by validation.
const EXISTING_TITLES_CHARS = 6000;
const REJECTED_TITLES_CHARS = 2000;

export function buildPrompt(input: PromptInput): { system: string; user: string } {
	const system = `You suggest what a student should study next, based on their recent notes.

The reader is a 4th-year computer engineering student. Skip beginner basics.
The student sorts notes into folders by subject, such as a language or tool. The folder is written before the title, as in "Docker/Volumes".

Rules:
- Suggest only well-known, real concepts, tools or techniques. Never invent features or tools.
- Each topic must be narrow enough for one note, and must be something the student has no note on yet.
- Connect each topic to one recent note. Copy its folder and title exactly into "source".
- The new note is saved in the same folder as its source, so the topic must fit that folder's subject.
- Return exactly 8 topics in this order: 5 "close", 2 "deeper", 1 "wildcard".
  - close: a neighbouring topic, at the same level as the source note.
  - deeper: how something in the source note works underneath, or an advanced part of it.
  - wildcard: a less obvious topic that the source note makes interesting.
- Spread the topics over different recent notes.

Fields:
- "title": the usual name of the topic, 1 to 5 words, without the folder. If the name alone is ambiguous, add the language or tool, such as "Java Streams" instead of "Streams".
- "summary": one sentence defining the topic. Don't mention the source note.
- "reason": one sentence on why the topic matters next to the source note. Write about the topic itself. Never mention the student, the reader or their notes.
- "question": one short, open question that writing the note should answer, at most 15 words. Start with How, Why, When or What. No yes/no questions. Ask about the topic in general. Don't build a claim, a number or an example into the question, because it could be wrong.
  - Good: "How does a bind mount differ from a named volume, and when would you choose each?"
  - Bad: "Why do bind mounts require root access?" It claims something that isn't true.

Write in English. Answer only with JSON.`;

	const parts = [
		"Recent notes:\n\n" +
			input.recent.map((n) => `### ${label(n)}\n${n.excerpt || "(empty)"}`).join("\n\n"),
		"Notes that already exist, so don't suggest these topics or renamed versions of them:\n" +
			notesByFolder(input.existing, EXISTING_TITLES_CHARS),
	];
	if (input.rejectedTitles.length > 0) {
		// Newest rejections are last in the list and matter most.
		parts.push(
			"Topics the student rejected, so don't suggest these or anything very similar:\n" +
				titleList([...input.rejectedTitles].reverse(), REJECTED_TITLES_CHARS),
		);
	}
	const focus = input.focus.trim();
	if (focus) parts.push(`Focus this month: ${focus}\nPrefer topics that serve this focus.`);
	parts.push("Suggest the 8 topics now.");
	return { system, user: parts.join("\n\n") };
}

/** One line per folder. Repeating the folder for each note would cost tokens, and so time. */
function notesByFolder(notes: { title: string; folder: string }[], maxChars: number): string {
	const folders = new Map<string, string[]>();
	let length = 0;
	for (const { title, folder } of notes) {
		length += title.length + 2;
		if (length > maxChars) break;
		folders.set(folder, [...(folders.get(folder) ?? []), title]);
	}
	return [...folders].map(([folder, titles]) => `- ${folder || "(no folder)"}: ${titles.join("; ")}`).join("\n");
}

function titleList(titles: string[], maxChars: number): string {
	let list = "";
	for (const title of titles) {
		if (list.length + title.length + 3 > maxChars) break;
		list += `- ${title}\n`;
	}
	return list.trimEnd();
}

/**
 * JSON schema for Ollama. The source is an enum, so the model can only pick a recent
 * note. prefixItems gives each of the 8 places its own kind, because the model
 * ignores the mix when it's only asked for in the prompt.
 */
export function topicSchema(recent: RecentNote[]): object {
	const text = { type: "string" };
	const source = { type: "string", enum: [...new Set(recent.map(label))] };
	return {
		type: "object",
		properties: {
			topics: {
				type: "array",
				minItems: MIX.length,
				maxItems: MIX.length,
				prefixItems: MIX.map((kind) => ({
					type: "object",
					properties: {
						title: text,
						kind: { type: "string", enum: [kind] },
						source,
						summary: text,
						reason: text,
						question: text,
					},
					required: ["title", "kind", "source", "summary", "reason", "question"],
				})),
			},
		},
		required: ["topics"],
	};
}

/** The model's answer wasn't usable JSON. */
export class BadAnswerError extends Error {}

/** Reads the raw answer. Throws BadAnswerError if it isn't a JSON object with a list of topics. */
export function parseTopics(raw: string): unknown[] {
	let answer: unknown;
	try {
		// Some models wrap JSON in a code fence even when told not to.
		answer = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
	} catch {
		throw new BadAnswerError("The model didn't return valid JSON.");
	}
	const topics = (answer as { topics?: unknown } | null)?.topics;
	if (!Array.isArray(topics) || topics.length === 0) {
		throw new BadAnswerError("The model's JSON has no topics.");
	}
	return topics;
}

/** Picks the topics to make pages for: one deeper, one wildcard, and close ones for the rest. */
export function pickTopics(topics: Suggestion[], max: number): Suggestion[] {
	const first = (kind: Kind): Suggestion[] => topics.filter((t) => t.kind === kind).slice(0, 1);
	const close = topics.filter((t) => t.kind === "close");
	const byPriority = new Set([...first("deeper"), ...first("wildcard"), ...close, ...topics]);
	const picked = new Set([...byPriority].slice(0, max));
	return topics.filter((t) => picked.has(t));
}

/** Drops topics that break the rules. Duplicates by meaning are handled later, in refill.ts. */
export function validateTopics(
	raw: unknown[],
	input: PromptInput,
): { topics: Suggestion[]; dropped: DroppedTopic[] } {
	const topics: Suggestion[] = [];
	const dropped: DroppedTopic[] = [];
	const sources = new Map(input.recent.map((n) => [label(n), n]));
	const existing = new Map(input.existing.map((n) => [titleKey(n.title), label(n)]));
	const rejected = new Map(input.rejectedTitles.map((t) => [titleKey(t), t]));
	const seen = new Map<string, string>();

	for (const item of raw) {
		const fields = (item ?? {}) as Record<string, unknown>;
		const get = (name: string): string => {
			const value = fields[name];
			return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
		};
		const title = get("title");
		const drop = (reason: string, match?: string): void => {
			dropped.push({ title: title || "(no title)", reason, ...(match ? { match } : {}) });
		};

		const empty = ["title", "summary", "reason", "question"].filter((name) => !get(name));
		if (empty.length > 0) {
			drop(`Missing ${empty.join(", ")}`);
			continue;
		}
		const kind = KINDS.find((k) => k === get("kind"));
		if (!kind) {
			drop("Unknown kind");
			continue;
		}
		const source = sources.get(get("source"));
		if (!source) {
			drop("Source is not a recent note");
			continue;
		}
		const key = titleKey(title);
		if (existing.has(key)) {
			drop("You already have this note", existing.get(key));
			continue;
		}
		if (rejected.has(key)) {
			drop("You rejected this topic", rejected.get(key));
			continue;
		}
		if (seen.has(key)) {
			drop("Suggested twice", seen.get(key));
			continue;
		}
		seen.set(key, title);
		topics.push({
			title,
			kind,
			source: source.title,
			sourcePath: source.path,
			summary: get("summary"),
			reason: get("reason"),
			question: get("question"),
		});
	}
	return { topics, dropped };
}
