import { beforeEach, describe, expect, it } from "vitest";
import { createPages } from "../src/learnPages";
import { OllamaUnreachableError } from "../src/ollama";
import type { Suggestion } from "../src/prompt";
import { Refiller } from "../src/refill";
import { parseData, type DroppedTopic, type LearnNextData } from "../src/state";
import { FakeVault } from "./fakeVault";

const MIN = 60_000;
let vault: FakeVault;
let data: LearnNextData;
let now: number;
let answers: (string | Error)[];
let calls: number;
let started: number;
let created: string[][];
let dropped: DroppedTopic[];
let errors: string[];
let refiller: Refiller;

const topic = (title: string, over: object = {}) => ({
	title, kind: "close", source: "Docker Volumes", summary: "s", reason: "Because.", question: "How?", ...over,
});
const answer = (...titles: string[]) => JSON.stringify({ topics: titles.map((t) => topic(t)) });
const suggestion = (title: string, over: object = {}) =>
	({ ...topic(title), sourcePath: "Tech/Docker Volumes.md", ...over }) as Suggestion;

function restart(): void {
	refiller = new Refiller({
		vault, data,
		save: async () => {},
		now: () => now,
		generate: async () => {
			const next = answers[Math.min(calls++, answers.length - 1)]!;
			if (next instanceof Error) throw next;
			return next;
		},
		dropDuplicates: async (topics) => ({ topics, dropped: [] }),
		createPages: async (topics) => topics.map((t) => t.title),
		notifyStarted: () => void started++,
		notifyCreated: (titles) => created.push(titles),
		logDropped: (list) => dropped.push(...list),
		notifyError: (m) => errors.push(m),
		onRunning: () => {},
	});
}

/** Reports the number of pages, then again after the wait. */
async function stayAt(count: number): Promise<void> {
	const check = { count, settled: true, nextCheckAt: null, pagesChanged: false };
	refiller.onCheck(check);
	now += MIN;
	refiller.onCheck(check);
	await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
	vault = new FakeVault();
	vault.put("Tech/Docker Volumes.md", "# Docker Volumes\nText");
	data = parseData(null);
	now = 0;
	answers = [answer("Bind Mounts")];
	calls = 0;
	started = 0;
	created = [];
	dropped = [];
	errors = [];
	restart();
});

describe("refill", () => {
	it("creates the pages without asking, and says so once", async () => {
		await stayAt(0);
		await stayAt(0);
		expect(created).toEqual([["Bind Mounts"]]);
		expect(data.pending).toBeNull();
		expect(calls).toBe(1);
	});
	it("refills again the next time no pages are left", async () => {
		await stayAt(0);
		await stayAt(1);
		answers = [answer("Named Pipes")];
		await stayAt(0);
		expect(created).toEqual([["Bind Mounts"], ["Named Pipes"]]);
	});
	it("creates at most 5 pages", async () => {
		answers = [answer("A", "B", "D", "E", "F", "G", "H", "I")];
		await refiller.run(true);
		expect(created[0]).toHaveLength(5);
	});
	it("uses topics saved by an earlier session, without the model", async () => {
		data.pending = { topics: [suggestion("Docker Volumes"), suggestion("OverlayFS")], dropped: [] };
		await stayAt(0);
		expect(created).toEqual([["OverlayFS"]]); // Docker Volumes has a note by now
		expect(calls).toBe(0);
	});
	it("retries invalid JSON once", async () => {
		answers = ["not json", answer("Bind Mounts")];
		await refiller.run(true);
		expect(calls).toBe(2);
		expect(created).toHaveLength(1);
	});
	it("shows an error after a second invalid answer", async () => {
		answers = ["not json"];
		await refiller.run(true);
		expect(calls).toBe(2);
		expect(errors).toHaveLength(1);
		expect(created).toEqual([]);
	});
	it("shows one notice when Ollama is off, and tries again after a restart", async () => {
		answers = [new OllamaUnreachableError("off")];
		await stayAt(0);
		await stayAt(1);
		await stayAt(0);
		expect(errors).toEqual(["off"]);
		answers = [answer("Bind Mounts")];
		restart();
		await stayAt(0);
		expect(created).toHaveLength(1);
	});
	it("doesn't loop when everything was dropped, and logs why", async () => {
		answers = [answer("Docker Volumes")];
		await stayAt(0);
		await stayAt(1);
		await stayAt(0);
		expect(created).toEqual([]);
		expect(errors).toHaveLength(1);
		expect(dropped).toMatchObject([{ title: "Docker Volumes" }]);
		expect(calls).toBe(1);
	});
	it("makes more pages by hand while there are still learn pages", async () => {
		await stayAt(3);
		expect(started).toBe(0);
		await refiller.run(true);
		expect(created).toEqual([["Bind Mounts"]]);
		expect(started).toBe(1);
	});
	it("runs only one at a time", async () => {
		await Promise.all([refiller.run(true), refiller.run(true)]);
		expect(calls).toBe(1);
	});
});

describe("creating pages", () => {
	let id = 0;
	const create = (...topics: Suggestion[]) =>
		createPages(topics, {
			vault, data, save: async () => {},
			now: () => new Date(2026, 11, 25, 0, 30).getTime(), newId: () => `id-${++id}`,
		});

	it("writes the template from CLAUDE.md", async () => {
		await create(suggestion("Bind Mounts"));
		expect(vault.text("Tech/Bind Mounts.md")).toBe(`---
tags: [learn]
learn-id: ${data.pages[0]!.id}
learn-source: "[[Docker Volumes]]"
learn-kind: close
learn-created: 2026-12-25
---

# Bind Mounts

> **Why:** Close to [[Docker Volumes]]. Because.
> **Docs:** https://duckduckgo.com/?q=Bind%20Mounts%20official%20documentation

**Question:** How?

`);
		expect(vault.note("Tech/Bind Mounts.md")).toMatchObject({ isLearn: true, learnId: data.pages[0]!.id });
	});
	it("cleans the filename but keeps the title", async () => {
		await create(suggestion("I/O Multiplexing"));
		expect(data.pages[0]).toMatchObject({ path: "Tech/I-O Multiplexing.md", title: "I/O Multiplexing" });
		expect(vault.note("Tech/I-O Multiplexing.md")!.title).toBe("I/O Multiplexing");
	});
	it("never overwrites a file, and still creates the others", async () => {
		const result = await create(suggestion("Docker Volumes"), suggestion("Bind Mounts"));
		expect(vault.text("Tech/Docker Volumes.md")).toBe("# Docker Volumes\nText");
		expect(result.failed).toHaveLength(1);
		expect(data.pages.map((p) => p.title)).toEqual(["Bind Mounts"]);
	});
	it("puts the page in its source's folder", async () => {
		vault.put("Tech/Java/Streams.md", "x");
		await create(suggestion("Collectors", { sourcePath: "Tech/Java/Streams.md" }));
		expect(data.pages[0]!.path).toBe("Tech/Java/Collectors.md");
	});
	it("uses the tech folder if the source's folder is gone or outside it", async () => {
		vault.put("Archive/Old.md", "x");
		await create(suggestion("One", { sourcePath: "Tech/Gone/X.md" }), suggestion("Two", { sourcePath: "Archive/Old.md" }));
		expect(data.pages.map((p) => p.path)).toEqual(["Tech/One.md", "Tech/Two.md"]);
	});
	it("works when the source is gone", async () => {
		await create(suggestion("Bind Mounts", { sourcePath: "Tech/Gone.md" }));
		expect(vault.text("Tech/Bind Mounts.md")).toContain("[[Gone]]");
	});
});
