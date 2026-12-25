import { afterEach, beforeEach, expect, it, vi } from "vitest";
import LearnNextPlugin from "../src/main";
import type { LearnNextData } from "../src/state";
import { FakeApp, notices, server } from "./obsidianStub";

// Runs the real main.ts through one full round: refill, finish, delete.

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
				title, kind: "close", source: "Docker/Docker Volumes", summary: `${title}.`, reason: "r", question: "q",
			}));
			return { status: 200, text: JSON.stringify({ message: { content: JSON.stringify({ topics }) } }) };
		}
		todoistCalls++;
		return { status: 500, text: "" };
	};
	app = new FakeApp();
	app.notes.put("Tech/Docker/Docker Volumes.md", "# Docker Volumes\nText\n", Date.now());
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
	expect(stored().pages.map((p) => p.path)).toEqual(["Tech/Docker/Bind Mounts.md", "Tech/Docker/OverlayFS.md"]);
	expect(stored().pending).toBeNull();
	expect(notices).toEqual(["Learn Next: new topics to learn: Bind Mounts, OverlayFS."]);
	expect(app.adapterFiles.has(".obsidian/plugins/learn-next/embeddings.json")).toBe(true);

	const text = app.notes.text("Tech/Docker/Bind Mounts.md");
	app.edit("Tech/Docker/Bind Mounts.md", text.replace("tags: [learn]", "tags: []"));
	await pass(62_000);
	expect(app.notes.text("Tech/Docker/Docker Volumes.md")).toContain("- [[Bind Mounts]]");
	expect(stored().pages).toHaveLength(1);
	expect(notices).toHaveLength(1);

	app.remove("Tech/Docker/OverlayFS.md");
	await pass(62_000);
	expect(stored().rejected.map((r) => r.title)).toEqual(["OverlayFS"]);
	// No pages left, so a refill ran by itself. Both topics are known now, so nothing was created.
	expect(notices).toHaveLength(2);
	expect(notices[1]).toContain("No new topics");
	expect(stored().pages).toEqual([]);
	expect(todoistCalls).toBe(0); // no token
});

it("makes pages from the sidebar button while a learn page is left", async () => {
	app.edit("Tech/Hand.md", "Tagged by hand #learn");
	await pass(70_000);
	expect(notices).toEqual([]); // no refill by itself
	(plugin as unknown as { ribbon: (() => void)[] }).ribbon[0]!();
	await pass(1000);
	expect(stored().pages).toHaveLength(2);
});

it("keeps working when Todoist fails", async () => {
	plugin.data.settings.todoistToken = "test";
	await pass(70_000);
	expect(todoistCalls).toBeGreaterThan(0);
	expect(stored().pages).toHaveLength(2);
});
