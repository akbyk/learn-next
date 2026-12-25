import { beforeEach, describe, expect, it } from "vitest";
import { PageTracker } from "../src/learnPages";
import { RefillTrigger } from "../src/refill";
import { parseData, type LearnNextData, type TrackedPage } from "../src/state";
import { FakeVault } from "./fakeVault";

const MIN = 60_000;
let vault: FakeVault;
let data: LearnNextData;
let now: number;
let questions: TrackedPage[][];
let answer: boolean;
let folderWarnings: number;
let tracker: PageTracker;
let trigger: RefillTrigger;

const pageText = (id: string, tag = true) => `---\ntags: [${tag ? "learn" : ""}]\nlearn-id: ${id}\n---\n# ${id}\n`;

function restart(): void {
	tracker = new PageTracker({
		vault, data,
		save: async () => {},
		now: () => now,
		askIfDeleted: async (pages) => (questions.push(pages), answer),
		warnFolderMissing: () => void folderWarnings++,
		requestCheck: () => {},
	});
	trigger = new RefillTrigger();
}

function addPage(id: string): void {
	vault.put(`Tech/${id}.md`, pageText(id));
	data.pages.push({ id, path: `Tech/${id}.md`, title: id, summary: "s", source: "Tech/Source.md", created: "2026-12-25" });
}

/** One check, as main.ts does it. Returns whether a refill would start. */
async function check(): Promise<boolean> {
	return trigger.decide(await tracker.check(), now).due;
}

const ids = () => data.pages.map((p) => p.id);

beforeEach(() => {
	vault = new FakeVault();
	vault.put("Tech/Source.md", "# Source\n");
	data = parseData(null);
	now = 0;
	questions = [];
	answer = false;
	folderWarnings = 0;
	restart();
});

describe("counting", () => {
	it("counts hand-tagged pages and new pages that aren't indexed yet", async () => {
		vault.put("Tech/Hand.md", "Some text #learn");
		vault.put("Other/Outside.md", "#learn");
		addPage("a");
		vault.unindexed.add("Tech/a.md");
		expect((await tracker.check()).count).toBe(2);
	});
});

describe("the wait", () => {
	it("refills once, a minute after the last tag is removed", async () => {
		addPage("a");
		expect(await check()).toBe(false);
		vault.put("Tech/a.md", pageText("a", false));
		expect(await check()).toBe(false);
		expect(ids()).toEqual(["a"]);
		now = MIN;
		expect(await check()).toBe(true);
		expect(ids()).toEqual([]);
		now = 5 * MIN;
		expect(await check()).toBe(false);
	});
	it("changes nothing if a tag removal is undone", async () => {
		addPage("a");
		vault.put("Tech/a.md", pageText("a", false));
		await check();
		now = 0.5 * MIN;
		vault.put("Tech/a.md", pageText("a"));
		await check();
		now = 2 * MIN;
		expect(await check()).toBe(false);
		expect(ids()).toEqual(["a"]);
	});
	it("changes nothing if a deletion is undone, and starts a new wait next time", async () => {
		addPage("a");
		vault.files.delete("Tech/a.md");
		await check();
		now = 0.9 * MIN;
		vault.put("Tech/a.md", pageText("a"));
		await check();
		vault.files.delete("Tech/a.md");
		now = 1.1 * MIN;
		await check();
		now = 1.5 * MIN;
		await check();
		expect(ids()).toEqual(["a"]);
		now = 2.2 * MIN;
		await check();
		expect(ids()).toEqual([]);
	});
	it("leaves a page alone while it isn't indexed", async () => {
		addPage("a");
		vault.unindexed.add("Tech/a.md");
		await check();
		now = 2 * MIN;
		await check();
		expect(ids()).toEqual(["a"]);
	});
	it("tells when to check again", async () => {
		addPage("a");
		vault.files.delete("Tech/a.md");
		now = 10;
		expect((await tracker.check()).nextCheckAt).toBe(10 + MIN);
	});
});

describe("renames and moves", () => {
	it("follows a page, its source and a renamed folder", async () => {
		addPage("a");
		await tracker.renamed("Tech/a.md", "Tech/sub/b.md");
		await tracker.renamed("Tech/Source.md", "Tech/New.md");
		await tracker.renamed("Tech/sub", "Tech/sub2");
		await tracker.renamed("Tech/sub", "Tech/sub2");
		expect(data.pages[0]).toMatchObject({ path: "Tech/sub2/b.md", source: "Tech/New.md" });
	});
	it("finds a page renamed while Obsidian was closed", async () => {
		addPage("a");
		vault.move("Tech/a.md", "Tech/renamed.md");
		await check();
		now = 2 * MIN;
		await check();
		expect(data.pages[0]!.path).toBe("Tech/renamed.md");
	});
	it("stops tracking a page that left the tech folder", async () => {
		addPage("a");
		vault.move("Tech/a.md", "Archive/a.md");
		await check();
		now = MIN;
		await check();
		expect(ids()).toEqual([]);
		expect(data.rejected).toEqual([]);
	});
});

describe("sync problems", () => {
	it("rejects nothing and doesn't refill when several pages are missing at once", async () => {
		for (const id of ["a", "b"]) {
			addPage(id);
			vault.files.delete(`Tech/${id}.md`);
		}
		await check();
		now = MIN;
		expect(await check()).toBe(false);
		now = 10 * MIN;
		expect(await check()).toBe(false);
		expect(ids()).toEqual(["a", "b"]);
		expect(questions).toHaveLength(1);
		expect(data.rejected).toEqual([]);
	});
	it("doesn't reject the last one when the others come back", async () => {
		for (const id of ["a", "b"]) {
			addPage(id);
			vault.files.delete(`Tech/${id}.md`);
		}
		await check();
		now = MIN;
		await check();
		vault.put("Tech/a.md", pageText("a"));
		now = 5 * MIN;
		await check();
		expect(ids()).toEqual(["a", "b"]);
	});
	it("ends them when Alaz confirms", async () => {
		answer = true;
		for (const id of ["a", "b"]) {
			addPage(id);
			vault.files.delete(`Tech/${id}.md`);
		}
		await check();
		now = MIN;
		await check();
		expect(await check()).toBe(true);
		expect(ids()).toEqual([]);
	});
	it("does nothing when the tech folder is missing", async () => {
		addPage("a");
		vault.files.clear();
		vault.folderMissing = true;
		await check();
		now = 5 * MIN;
		expect(await check()).toBe(false);
		expect(ids()).toEqual(["a"]);
		expect(folderWarnings).toBe(1);
	});
});

describe("refill trigger", () => {
	it("is due after a restart if there are still no pages", async () => {
		await check();
		now = MIN;
		expect(await check()).toBe(true);
		restart();
		now = 2 * MIN;
		await check();
		now = 3 * MIN;
		expect(await check()).toBe(true);
	});
	it("doesn't run if a page appears during the wait", async () => {
		await check();
		addPage("a");
		now = MIN;
		expect(await check()).toBe(false);
	});
});
