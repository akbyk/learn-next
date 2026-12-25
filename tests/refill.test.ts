import { beforeEach, describe, expect, it } from "vitest";
import { createPages } from "../src/learnPages";
import { OllamaUnreachableError } from "../src/ollama";
import type { Suggestion } from "../src/prompt";
import { Refiller } from "../src/refill";
import { parseData, type LearnNextData, type PendingRefill } from "../src/state";
import { FakeVault } from "./fakeVault";

const MIN = 60_000;
let vault: FakeVault;
let data: LearnNextData;
let now: number;
let answers: (string | Error)[];
let calls: number;
let ready: PendingRefill[];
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
		notifyReady: (p) => ready.push(p),
		notifyError: (m) => errors.push(m),
		onChange: () => {},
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
	ready = [];
	errors = [];
	restart();
});

describe("refill", () => {
	it("saves the suggestions and announces them once", async () => {
		await stayAt(0);
		await stayAt(0);
		expect(data.pending!.topics.map((t) => t.title)).toEqual(["Bind Mounts"]);
		expect(ready).toHaveLength(1);
		expect(calls).toBe(1);
	});
	it("still refills later after the preview was closed without creating", async () => {
		await stayAt(0); // the suggestions stay in data.pending, nothing else happens
		await stayAt(1);
		answers = [answer("Named Pipes")];
		await stayAt(0);
		expect(data.pending!.topics[0]!.title).toBe("Named Pipes");
		await refiller.run(true);
		expect(calls).toBe(3);
	});
	it("offers unreviewed suggestions again after a restart, without the model", async () => {
		await stayAt(0);
		restart();
		await stayAt(0);
		expect(ready).toHaveLength(2);
		expect(calls).toBe(1);
	});
	it("retries invalid JSON once", async () => {
		answers = ["not json", answer("Bind Mounts")];
		await refiller.run(true);
		expect(calls).toBe(2);
		expect(data.pending!.topics).toHaveLength(1);
	});
	it("shows an error after a second invalid answer", async () => {
		answers = ["not json"];
		await refiller.run(true);
		expect(calls).toBe(2);
		expect(errors).toHaveLength(1);
		expect(data.pending).toBeNull();
	});
	it("shows one notice when Ollama is off, and tries again after a restart", async () => {
		answers = [new OllamaUnreachableError("off")];
		await stayAt(0);
		await stayAt(1);
		await stayAt(0);
		expect(errors).toEqual(["off"]);
		expect(data.pending).toBeNull();
		answers = [answer("Bind Mounts")];
		restart();
		await stayAt(0);
		expect(data.pending!.topics).toHaveLength(1);
	});
	it("keeps a result where everything was dropped, and doesn't loop", async () => {
		answers = [answer("Docker Volumes")];
		await stayAt(0);
		await stayAt(1);
		await stayAt(0);
		expect(data.pending).toMatchObject({ topics: [], dropped: [{ title: "Docker Volumes" }] });
		expect(calls).toBe(1);
	});
	it("runs only one at a time", async () => {
		await Promise.all([refiller.run(true), refiller.run(true)]);
		expect(calls).toBe(1);
	});
	it("keeps earlier suggestions when a new refill fails", async () => {
		await refiller.run(true);
		answers = [new Error("boom")];
		await refiller.run(true);
		expect(data.pending!.topics).toHaveLength(1);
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
	it("works when the source is gone", async () => {
		await create(suggestion("Bind Mounts", { sourcePath: "Tech/Gone.md" }));
		expect(vault.text("Tech/Bind Mounts.md")).toContain("[[Gone]]");
	});
});
