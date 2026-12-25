import { beforeEach, describe, expect, it } from "vitest";
import { addLearnedLink, PageTracker } from "../src/learnPages";
import { pickRecent } from "../src/recent";
import { parseData, type LearnNextData } from "../src/state";
import { FakeVault } from "./fakeVault";

const MIN = 60_000;
const DAY = 86_400_000;
let vault: FakeVault;
let data: LearnNextData;
let now: number;
let tracker: PageTracker;

const page = (tag: string) => `---\ntags: [${tag}]\nlearn-id: 1\n---\n# Bind Mounts\n`;

async function confirm(): Promise<void> {
	await tracker.check();
	now += MIN;
	await tracker.check();
}

beforeEach(() => {
	now = 100 * DAY;
	vault = new FakeVault();
	vault.put("Tech/Docker Volumes.md", "# Docker Volumes\nText\n", 5);
	vault.put("Tech/Bind Mounts.md", page("learn"), now);
	data = parseData({
		pages: [{ id: "1", path: "Tech/Bind Mounts.md", title: "Bind Mounts", summary: "Host dirs", source: "Tech/Docker Volumes.md", created: "" }],
		todoist: { taskId: "t", pageId: "1" },
	});
	tracker = new PageTracker({
		vault, data, save: async () => {}, now: () => now,
		askIfDeleted: async () => false, warnFolderMissing: () => {}, requestCheck: () => {},
	});
});

describe("finishing", () => {
	it("links from the source and keeps its mtime, so it isn't a recent note", async () => {
		vault.put("Tech/Bind Mounts.md", page(""), now);
		await confirm();
		expect(vault.text("Tech/Docker Volumes.md")).toBe("# Docker Volumes\nText\n\n## Learned next\n\n- [[Bind Mounts]]\n");
		expect(vault.note("Tech/Docker Volumes.md")!.mtime).toBe(5);
		for (const n of ["a", "b"]) vault.put(`Tech/${n}.md`, "x", now);
		expect(pickRecent(vault.techNotes(), now).map((n) => n.title)).not.toContain("Docker Volumes");
		expect(data).toMatchObject({ pages: [], rejected: [], todoist: { end: "complete" } });
	});
	it("skips the link if the source is gone", async () => {
		vault.files.delete("Tech/Docker Volumes.md");
		vault.put("Tech/Bind Mounts.md", page(""));
		await confirm();
		expect(data.pages).toEqual([]);
		expect(vault.files.has("Tech/Docker Volumes.md")).toBe(false);
	});
	it("changes nothing if undone within the wait", async () => {
		vault.put("Tech/Bind Mounts.md", page(""));
		await tracker.check();
		vault.put("Tech/Bind Mounts.md", page("learn"));
		await confirm();
		expect(vault.text("Tech/Docker Volumes.md")).not.toContain("Learned next");
		expect(data.todoist!.end).toBeUndefined();
	});
});

describe("other endings", () => {
	it("remembers a deleted page as rejected", async () => {
		vault.files.delete("Tech/Bind Mounts.md");
		await confirm();
		expect(data.rejected).toEqual([{ title: "Bind Mounts", summary: "Host dirs", vector: null }]);
		expect(data).toMatchObject({ pages: [], todoist: { end: "delete" } });
	});
	it("neither links nor rejects a page moved out of the folder", async () => {
		vault.move("Tech/Bind Mounts.md", "Archive/Bind Mounts.md");
		await confirm();
		expect(data).toMatchObject({ pages: [], rejected: [], todoist: { end: "complete" } });
		expect(vault.text("Tech/Docker Volumes.md")).not.toContain("Learned next");
	});
});

describe("adding the link", () => {
	it("adds to an existing section, before the next heading", () => {
		expect(addLearnedLink("## Learned next\n\n- [[A]]\n\n## Later\nx\n", "B")).toBe(
			"## Learned next\n\n- [[A]]\n- [[B]]\n\n## Later\nx\n",
		);
		expect(addLearnedLink("## Learned next", "B")).toBe("## Learned next\n\n- [[B]]\n");
	});
	it("doesn't add the same link twice", () => {
		const once = addLearnedLink("Text", "A");
		expect(addLearnedLink(once, "A")).toBe(once);
	});
	it("still adds it when the note links there elsewhere", () => {
		expect(addLearnedLink("See [[A]].", "A")).toBe("See [[A]].\n\n## Learned next\n\n- [[A]]\n");
	});
	it("keeps Windows line endings", () => {
		expect(addLearnedLink("a\r\n## Learned next\r\n- [[A]]\r\n", "B")).toBe(
			"a\r\n## Learned next\r\n- [[A]]\r\n- [[B]]\r\n",
		);
	});
});
