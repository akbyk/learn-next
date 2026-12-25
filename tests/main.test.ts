import { afterEach, beforeEach, expect, it, vi } from "vitest";
import LearnNextPlugin from "../src/main";
import type { LearnNextData, PendingRefill } from "../src/state";
import type { Suggestion } from "../src/prompt";
import { FakeApp, notices, server } from "./obsidianStub";

// Runs the real main.ts through one full round: refill, create, finish, delete.

let app: FakeApp;
let plugin: LearnNextPlugin;
let todoistCalls: number;

const stored = () => (plugin as unknown as { stored: LearnNextData }).stored;
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(async () => {
	vi.useFakeTimers();
	vi.stubGlobal("window", globalThis);
	notices.length = 0;
	todoistCalls = 0;
	const vectors: string[] = [];
	server.handle = ({ url, body }) => {
		if (url.endsWith("/api/embed")) {
			// Every text gets its own direction, so nothing counts as a duplicate.
			const embeddings = (JSON.parse(body!) as { input: string[] }).input.map((text) => {
				if (!vectors.includes(text)) vectors.push(text);
				return Array.from({ length: 100 }, (_, i) => (i === vectors.indexOf(text) ? 1 : 0));
			});
			return { status: 200, text: JSON.stringify({ embeddings }) };
		}
		if (url.endsWith("/api/chat")) {
			const topics = ["Bind Mounts", "OverlayFS"].map((title) => ({
				title, kind: "close", source: "Docker Volumes", summary: `${title}.`, reason: "r", question: "q",
			}));
			return { status: 200, text: JSON.stringify({ message: { content: JSON.stringify({ topics }) } }) };
		}
		todoistCalls++;
		return { status: 500, text: "" };
	};
	app = new FakeApp();
	app.notes.put("Tech/Docker Volumes.md", "# Docker Volumes\nText\n", Date.now());
	plugin = new LearnNextPlugin(app as never, { id: "learn-next", dir: ".obsidian/plugins/learn-next" } as never);
	await plugin.onload();
});

afterEach(() => {
	plugin.unload();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it("goes through a full round", async () => {
	await pass(30_000);
	expect(stored()).toBeNull();
	await pass(40_000);
	expect(stored().pending!.topics).toHaveLength(2);
	expect(notices).toEqual(["Learn Next: 2 new topics ready. Click to choose."]);
	expect(app.adapterFiles.has(".obsidian/plugins/learn-next/embeddings.json")).toBe(true);

	// What the preview's button does.
	const { pending } = plugin.data;
	await (plugin as unknown as { createPages(p: PendingRefill, t: Suggestion[]): Promise<void> })
		.createPages(pending!, pending!.topics);
	expect(stored().pending).toBeNull();
	expect(stored().pages.map((p) => p.path)).toEqual(["Tech/Bind Mounts.md", "Tech/OverlayFS.md"]);

	const text = app.notes.text("Tech/Bind Mounts.md");
	app.edit("Tech/Bind Mounts.md", text.replace("tags: [learn]", "tags: []"));
	await pass(62_000);
	expect(app.notes.text("Tech/Docker Volumes.md")).toContain("- [[Bind Mounts]]");
	expect(stored().pages).toHaveLength(1);
	expect(notices).toHaveLength(1);

	app.remove("Tech/OverlayFS.md");
	await pass(62_000);
	expect(stored().rejected.map((r) => r.title)).toEqual(["OverlayFS"]);
	// No pages left, so the next refill ran by itself and skipped both known topics.
	expect(stored().pending).toMatchObject({ topics: [], dropped: [{ title: "Bind Mounts" }, { title: "OverlayFS" }] });
	expect(todoistCalls).toBe(0); // no token
});

it("keeps working when Todoist fails", async () => {
	plugin.data.settings.todoistToken = "test";
	await pass(70_000);
	const { pending } = plugin.data;
	await (plugin as unknown as { createPages(p: PendingRefill, t: Suggestion[]): Promise<void> })
		.createPages(pending!, pending!.topics);
	await pass(1000);
	expect(todoistCalls).toBeGreaterThan(0);
	expect(stored().pages).toHaveLength(2);
});
