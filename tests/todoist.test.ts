import { beforeEach, describe, expect, it } from "vitest";
import type { Http } from "../src/ollama";
import { parseData, type LearnNextData } from "../src/state";
import { TodoistSync } from "../src/todoist";

interface Task { id: string; content: string; description: string; project_id: string; state: "open" | "completed" | "deleted" }

let tasks: Task[];
let projects: { id: string; name: string }[];
let requests: string[];
let sent: string[];
let fail: ((method: string, path: string) => number | "after" | null) | null;
let hideCompleted: boolean;
let data: LearnNextData;
let notices: string[];
let sync: TodoistSync;

/** A small Todoist. The docs don't say how completed tasks are returned, so both ways are tested. */
const http: Http = async ({ url, method, body }) => {
	const { pathname, searchParams } = new URL(url);
	const path = pathname.replace("/api/v1", "");
	requests.push(`${method} ${path}`);
	if (body) sent.push(body);
	const failure = fail?.(method, path);
	if (typeof failure === "number") return { status: failure, text: "" };
	const reply = (status: number, value?: unknown) => {
		if (failure === "after") throw new Error("connection lost");
		return { status, text: value === undefined ? "" : JSON.stringify(value) };
	};
	const show = (t: Task) => ({ ...t, checked: t.state === "completed", is_deleted: t.state === "deleted" });
	const fields = body ? (JSON.parse(body) as Partial<Task>) : {};
	if (path === "/projects") {
		// One project per page, to test pagination.
		const i = Number(searchParams.get("cursor") ?? 0);
		return reply(200, { results: projects.slice(i, i + 1), next_cursor: i + 1 < projects.length ? String(i + 1) : null });
	}
	if (path === "/tasks" && method === "GET") {
		const open = tasks.filter((t) => t.state === "open" && t.project_id === searchParams.get("project_id"));
		return reply(200, { results: open.map(show), next_cursor: null });
	}
	if (path === "/tasks") {
		const task = { id: `t${tasks.length + 1}`, state: "open", ...fields } as Task;
		tasks.push(task);
		return reply(200, show(task));
	}
	const [, , id, action] = path.split("/");
	const task = tasks.find((t) => t.id === id);
	if (!task || (hideCompleted && task.state !== "open")) return reply(404);
	if (action === "close") task.state = "completed";
	else if (method === "DELETE") task.state = "deleted";
	else if (method === "POST") Object.assign(task, fields);
	else return reply(200, show(task));
	return reply(method === "POST" && !action ? 200 : 204, method === "POST" && !action ? show(task) : undefined);
};

const page = (id: string, created = "2026-12-25") =>
	({ id, path: `Tech/${id}.md`, title: id, summary: "secret summary", source: "Tech/S.md", created });
const open = () => tasks.filter((t) => t.state === "open").map((t) => t.content);
const newSync = () =>
	new TodoistSync({ http, data, save: async () => {}, vaultName: "My Vault", notify: (m) => notices.push(m) });

/** What PageTracker does when a page ends. */
function end(id: string, how: "complete" | "delete"): void {
	data.pages = data.pages.filter((p) => p.id !== id);
	if (data.todoist?.pageId === id) data.todoist.end = how;
}

beforeEach(() => {
	tasks = [];
	projects = [{ id: "p1", name: "Inbox" }, { id: "p2", name: "Grimoire" }];
	requests = [];
	sent = [];
	fail = null;
	hideCompleted = false;
	notices = [];
	data = parseData({ settings: { todoistToken: "test", focus: "" }, pages: [page("B", "2026-12-25"), page("A & B", "2026-12-24")] });
	sync = newSync();
});

describe("Todoist sync", () => {
	it("creates one task for the oldest page, with title and link only", async () => {
		await sync.sync();
		expect(tasks).toHaveLength(1);
		expect(JSON.parse(sent[0]!)).toEqual({
			content: "A & B",
			description: "obsidian://open?vault=My%20Vault&file=Tech%2FA%20%26%20B.md",
			project_id: "p2",
		});
	});
	it("never creates a second task when repeated, at once or after a restart", async () => {
		await Promise.all([sync.sync(), sync.sync(), sync.sync()]);
		await sync.sync();
		await newSync().sync();
		expect(tasks).toHaveLength(1);
	});
	it("adopts the task if the answer to creating it was lost", async () => {
		fail = (method, path) => (method === "POST" && path === "/tasks" ? "after" : null);
		await sync.sync();
		expect(data.todoist).toBeNull();
		fail = null;
		await sync.sync();
		expect(tasks).toHaveLength(1);
		expect(data.todoist!.taskId).toBe("t1");
	});
	it("moves on when a page is finished or deleted", async () => {
		await sync.sync();
		end("A & B", "complete");
		await sync.sync();
		expect(tasks.map((t) => t.state)).toEqual(["completed", "open"]);
		end("B", "delete");
		await sync.sync();
		expect(tasks.map((t) => t.state)).toEqual(["completed", "deleted"]);
		expect(data.todoist).toBeNull();
	});
	it("catches up after a failure, even after a restart", async () => {
		await sync.sync();
		end("A & B", "delete");
		fail = () => 503;
		await sync.sync();
		expect(open()).toEqual(["A & B"]);
		fail = null;
		await newSync().sync();
		expect(tasks.map((t) => t.state)).toEqual(["deleted", "open"]);
	});
	it.each([false, true])("doesn't recreate a task completed in Todoist (404: %s)", async (notFound) => {
		hideCompleted = notFound;
		await sync.sync();
		tasks[0]!.state = "completed";
		await sync.sync();
		await newSync().sync();
		expect(tasks).toHaveLength(1);
		end("A & B", "complete");
		await sync.sync();
		expect(open()).toEqual(["B"]);
	});
	it("updates the link after a rename", async () => {
		await sync.sync();
		data.pages[1]!.path = "Tech/New.md";
		await sync.sync();
		expect(tasks).toHaveLength(1);
		expect(tasks[0]!.description).toContain("Tech%2FNew.md");
	});
	it("does nothing without a token", async () => {
		data.settings.todoistToken = "";
		await sync.sync();
		expect(requests).toEqual([]);
	});
	it("says so once when the project is missing, and doesn't create it", async () => {
		projects = [];
		await sync.sync();
		await sync.sync();
		expect(notices).toHaveLength(1);
		expect(requests.every((r) => r.startsWith("GET"))).toBe(true);
	});
	it("says so once when the token is refused", async () => {
		fail = () => 401;
		await sync.sync();
		await sync.sync();
		expect(notices).toHaveLength(1);
	});
});
