import { beforeEach, describe, expect, it } from "vitest";
import { dropDuplicates, EmbeddingStore, similarity, type EmbeddingFile } from "../src/embeddings";
import type { Suggestion } from "../src/prompt";
import type { RejectedTopic } from "../src/state";
import { FakeVault } from "./fakeVault";

// A fake model: each word gets its own dimension, so shared words mean similar vectors.
const words: string[] = [];
let embedded: string[];
const embed = async (texts: string[]): Promise<number[][]> => {
	embedded.push(...texts);
	return texts.map((text) => {
		const vector = new Array<number>(300).fill(0);
		for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
			if (!words.includes(word)) words.push(word);
			vector[words.indexOf(word)]! += 1;
		}
		return vector;
	});
};

let vault: FakeVault;
let stored: EmbeddingFile | null;
let modelChanges: number;
let store: EmbeddingStore;

const newStore = () =>
	new EmbeddingStore({
		vault, embed,
		load: async () => stored,
		save: async (file) => void (stored = structuredClone(file)),
		onModelChange: async () => void modelChanges++,
	});
const topic = (title: string, summary: string) =>
	({ title, summary, kind: "close", source: "x", sourcePath: "Tech/x.md", reason: "r", question: "q" }) as Suggestion;

beforeEach(() => {
	vault = new FakeVault();
	vault.put("Tech/Bind Mounts.md", "---\ntags: [a]\n---\nhost directory inside container", 1);
	vault.put("Tech/Paging.md", "virtual memory pages frames", 1);
	vault.put("Other/Diary.md", "private", 1);
	embedded = [];
	stored = null;
	modelChanges = 0;
	store = newStore();
});

describe("store", () => {
	it("embeds tech notes only, without frontmatter", async () => {
		await store.update();
		expect(stored!.notes.map((n) => n.path)).toEqual(["Tech/Bind Mounts.md", "Tech/Paging.md"]);
		expect(embedded).toHaveLength(4);
		expect(embedded[0]).toBe("Bind Mounts\nhost directory inside container");
	});
	it("cuts the two texts to their lengths", async () => {
		vault.put("Tech/Paging.md", "word ".repeat(3000), 2);
		await store.update();
		expect(embedded[2]!.length).toBeLessThan(320);
		expect(embedded[3]!.length).toBe(4000);
	});
	it("after a restart, embeds only changed notes and forgets deleted ones", async () => {
		await store.update();
		embedded = [];
		vault.files.delete("Tech/Bind Mounts.md");
		vault.put("Tech/Paging.md", "changed", 2);
		store = newStore();
		await store.load();
		await store.update();
		expect(embedded).toHaveLength(2);
		expect(stored!.notes.map((n) => n.path)).toEqual(["Tech/Paging.md"]);
	});
	it("follows a rename and embeds the new title", async () => {
		await store.update();
		vault.move("Tech/Paging.md", "Tech/Page Tables.md");
		store.renamed("Tech/Paging.md", "Tech/Page Tables.md");
		expect(store.related("Tech/Page Tables.md", 5)).toHaveLength(1);
		await store.update();
		expect(embedded[embedded.length - 1]).toContain("Page Tables");
	});
	it("rebuilds everything when the model changes", async () => {
		await store.update();
		stored!.model = "old-model";
		embedded = [];
		store = newStore();
		await store.load();
		expect(modelChanges).toBe(1);
		await store.update();
		expect(embedded).toHaveLength(4);
	});
	it("keeps the vectors if the tech folder vanishes", async () => {
		await store.update();
		vault.files.clear();
		vault.folderMissing = true;
		await store.update();
		expect(stored!.notes).toHaveLength(2);
	});
	it("keeps working after a failed update", async () => {
		const failing = new EmbeddingStore({
			vault, embed: async () => { throw new Error("off"); },
			load: async () => null, save: async () => {}, onModelChange: async () => {},
		});
		await expect(failing.update()).rejects.toThrow("off");
		await expect(failing.update()).rejects.toThrow("off");
	});
	it("lists the closest pairs", async () => {
		vault.put("Tech/Bind Mounts 2.md", "host directory inside container", 1);
		await store.update();
		const pairs = store.closestPairs(1);
		expect([pairs[0]!.a, pairs[0]!.b].sort()).toEqual(["Tech/Bind Mounts 2.md", "Tech/Bind Mounts.md"]);
	});
});

describe("duplicates", () => {
	it("drops a topic close to a note, with the match and score", async () => {
		const result = await dropDuplicates([topic("Mounts Bind", "host directory inside container")], [], store, embed);
		expect(result.topics).toEqual([]);
		expect(result.dropped[0]).toMatchObject({ reason: "Too close to an existing note", match: "Bind Mounts" });
		expect(result.dropped[0]!.score).toBeCloseTo(1);
	});
	it("drops a topic close to a rejected one, and stores the rejected vector", async () => {
		const rejected: RejectedTopic[] = [{ title: "Helm Charts", summary: "kubernetes package templates", vector: null }];
		const result = await dropDuplicates([topic("Charts Helm", "kubernetes package templates")], rejected, store, embed);
		expect(result.dropped[0]).toMatchObject({ reason: "Too close to a rejected topic", match: "Helm Charts" });
		expect(rejected[0]!.vector).not.toBeNull();
	});
	it("keeps only the first of two similar suggestions", async () => {
		const result = await dropDuplicates(
			[topic("Raft", "consensus between servers"), topic("Raft", "consensus between servers"), topic("Tries", "prefix tree")],
			[], store, embed,
		);
		expect(result.topics.map((t) => t.title)).toEqual(["Raft", "Tries"]);
		expect(result.dropped[0]!.reason).toBe("Too close to another suggestion");
	});
	it("compares by cosine", () => {
		expect(similarity([1, 0], [2, 0])).toBe(1);
		expect(similarity([1, 0], [0, 1])).toBe(0);
		expect(similarity([0, 0], [1, 1])).toBe(0);
	});
});
