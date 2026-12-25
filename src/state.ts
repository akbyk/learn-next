import type { Suggestion } from "./prompt";

/** A learn page the plugin created. */
export interface TrackedPage {
	id: string; // same as learn-id in the page
	path: string;
	title: string;
	summary: string; // needed if the page is deleted
	source: string; // path of the source note
	created: string; // ISO date and time
}

export interface RejectedTopic {
	title: string;
	summary: string;
	vector: number[] | null; // null until it has been embedded
}

export interface DroppedTopic {
	title: string;
	reason: string;
	match?: string;
	score?: number;
}

/** A finished refill whose pages haven't been created yet. Survives a restart in between. */
export interface PendingRefill {
	topics: Suggestion[];
	dropped: DroppedTopic[];
}

export interface TodoistState {
	taskId: string;
	pageId: string;
	/** Set when the page has ended, so the task can still be closed after a failed sync or a restart. */
	end?: "complete" | "delete";
}

export interface LearnNextData {
	settings: { todoistToken: string; focus: string };
	pages: TrackedPage[];
	rejected: RejectedTopic[];
	pending: PendingRefill | null;
	todoist: TodoistState | null;
}

/** Fills in whatever is missing from a stored data.json. It is null on first run. */
export function parseData(stored: unknown): LearnNextData {
	const data = (stored ?? {}) as Partial<LearnNextData>;
	return {
		settings: { todoistToken: "", focus: "", ...data.settings },
		pages: data.pages ?? [],
		rejected: data.rejected ?? [],
		pending: data.pending ?? null,
		todoist: data.todoist ?? null,
	};
}
