import { CONFIG } from "./config";
import type { Http } from "./ollama";
import type { LearnNextData, TrackedPage } from "./state";

const API = "https://api.todoist.com/api/v1";

interface Task {
	id: string;
	content: string;
	description: string;
	checked?: boolean;
	is_deleted?: boolean;
}

export interface TodoistDeps {
	http: Http;
	data: LearnNextData;
	save: () => Promise<void>;
	vaultName: string;
	notify: (message: string) => void;
}

/**
 * Keeps one task in Todoist for the oldest learn page. Each sync compares what
 * should be there with what is there, so running it again is always safe, and a
 * failed sync is simply caught up by the next one.
 */
export class TodoistSync {
	private running: Promise<void> | null = null;
	private again = false;
	private notified = new Set<string>();

	constructor(private deps: TodoistDeps) {}

	/** Never throws. Calls during a sync lead to one more sync afterwards. */
	sync(): Promise<void> {
		if (this.running) {
			this.again = true;
			return this.running;
		}
		this.running = this.syncUntilDone().finally(() => (this.running = null));
		return this.running;
	}

	private async syncUntilDone(): Promise<void> {
		do {
			this.again = false;
			try {
				await this.syncOnce();
			} catch (error) {
				// Only the message: it never contains the token.
				console.warn(`Learn Next: Todoist sync failed. ${error instanceof Error ? error.message : ""}`);
			}
		} while (this.again);
	}

	private async syncOnce(): Promise<void> {
		const { data, save } = this.deps;
		if (!data.settings.todoistToken) return;

		const wanted = oldestPage(data.pages);
		const stored = data.todoist;
		if (stored && (stored.end || stored.pageId !== wanted?.id)) {
			// 404 means the task is already gone, which is what we want.
			if (stored.end === "delete") await this.call("DELETE", `/tasks/${stored.taskId}`);
			else await this.call("POST", `/tasks/${stored.taskId}/close`);
			data.todoist = null;
			await save();
		}
		if (!wanted) return;

		const content = wanted.title;
		const description = this.link(wanted.path);

		if (data.todoist) {
			const task = (await this.call("GET", `/tasks/${data.todoist.taskId}`)) as Task | null;
			// Completed or deleted by Alaz in Todoist. Wait until the page itself ends.
			if (!task || task.checked || task.is_deleted) return;
			if (task.content !== content || task.description !== description) {
				await this.call("POST", `/tasks/${task.id}`, { content, description });
			}
			return;
		}

		const projectId = await this.findProject();
		if (projectId === null) {
			this.notifyOnce(`there is no Todoist project called "${CONFIG.todoistProject}", so no task was created.`);
			return;
		}
		// If an earlier sync created the task but its answer got lost, use that task.
		let task = await this.find<Task>(`/tasks?project_id=${encodeURIComponent(projectId)}`, (t) => t.description === description);
		task ??= (await this.call("POST", "/tasks", { content, description, project_id: projectId })) as Task | null;
		if (!task?.id) throw new Error("Todoist didn't return the new task.");
		data.todoist = { taskId: task.id, pageId: wanted.id };
		// The page may have ended while the request was running. Then the next sync closes the task.
		if (!data.pages.some((p) => p.id === wanted.id)) {
			const rejected = data.rejected.some((r) => r.title === wanted.title);
			data.todoist.end = rejected ? "delete" : "complete";
			this.again = true;
		}
		await save();
	}

	private link(path: string): string {
		return `obsidian://open?vault=${encodeURIComponent(this.deps.vaultName)}&file=${encodeURIComponent(path)}`;
	}

	private async findProject(): Promise<string | null> {
		const project = await this.find<{ id: string; name: string }>("/projects", (p) => p.name === CONFIG.todoistProject);
		return project?.id ?? null;
	}

	/** Goes through a paginated list until something matches. */
	private async find<T>(path: string, matches: (item: T) => boolean): Promise<T | null> {
		let cursor: string | null = null;
		do {
			const query: string = `${path.includes("?") ? "&" : "?"}limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
			const page = (await this.call("GET", path + query)) as { results: T[]; next_cursor: string | null } | null;
			if (!page) throw new Error(`Todoist has no ${path}.`);
			const found = page.results.find(matches);
			if (found) return found;
			cursor = page.next_cursor;
		} while (cursor);
		return null;
	}

	/** Returns the parsed answer, or null for "not found" and empty answers. */
	private async call(method: string, path: string, body?: object): Promise<unknown> {
		const response = await this.deps.http({
			url: API + path,
			method,
			headers: {
				Authorization: `Bearer ${this.deps.data.settings.todoistToken}`,
				...(body ? { "Content-Type": "application/json" } : {}),
			},
			...(body ? { body: JSON.stringify(body) } : {}),
		});
		if (response.status === 404 || response.status === 410) return null;
		if (response.status === 401 || response.status === 403) {
			this.notifyOnce("Todoist refused the token. Check it in the settings.");
		}
		if (response.status < 200 || response.status >= 300) {
			throw new Error(`${method} ${path.split("?")[0]} answered ${response.status}`);
		}
		return response.text ? JSON.parse(response.text) : null;
	}

	private notifyOnce(message: string): void {
		if (this.notified.has(message)) return;
		this.notified.add(message);
		this.deps.notify(message);
	}
}

/** Pages made together keep their order in the list. */
export function oldestPage(pages: TrackedPage[]): TrackedPage | null {
	return pages.reduce<TrackedPage | null>((oldest, p) => (oldest && oldest.created <= p.created ? oldest : p), null);
}
