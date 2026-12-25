import { describe, expect, it } from "vitest";
import { BadAnswerError, buildPrompt, parseTopics, pickTopics, type Suggestion, topicSchema, validateTopics } from "../src/prompt";
import { collectInput, pickRecent } from "../src/recent";
import { FakeVault, fixtureVault } from "./fakeVault";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const input = {
	recent: [{ title: "Docker Volumes", path: "Tech/Docker/Docker Volumes.md", folder: "Docker", excerpt: "x" }],
	existing: [{ title: "Docker Volumes", folder: "Docker" }, { title: "C", folder: "" }],
	rejectedTitles: ["Kubernetes"],
	focus: "",
};
const topic = (over: object = {}) => ({
	title: "Bind Mounts", kind: "close", source: "Docker/Docker Volumes",
	summary: "s", reason: "r", question: "q", ...over,
});

describe("recent notes", () => {
	const learn = "---\ntags: [learn]\n---\n";
	it("leaves out learn pages, hand-tagged ones and ones not indexed yet", () => {
		const v = new FakeVault();
		for (const n of ["a", "b", "c"]) v.put(`Tech/${n}.md`, "x", NOW);
		v.put("Tech/page.md", learn, NOW);
		v.put("Tech/new.md", "x", NOW);
		v.unindexed.add("Tech/new.md");
		expect(pickRecent(v.techNotes(), NOW).map((n) => n.title)).toEqual(["a", "b", "c"]);
	});
	it("falls back to the 10 latest when fewer than 3 are recent", () => {
		const v = new FakeVault();
		for (let i = 0; i < 12; i++) v.put(`Tech/${i}.md`, "x", NOW - (i < 2 ? 0 : 30 * DAY + i));
		expect(pickRecent(v.techNotes(), NOW)).toHaveLength(10);
	});
	it("takes at most 15", () => {
		const v = new FakeVault();
		for (let i = 0; i < 20; i++) v.put(`Tech/${i}.md`, "x", NOW - i);
		expect(pickRecent(v.techNotes(), NOW)).toHaveLength(15);
	});
});

describe("prompt", () => {
	it("contains the notes, titles and focus", async () => {
		const { user } = buildPrompt(await collectInput(fixtureVault(NOW), NOW, ["Kubernetes"], "databases"));
		expect(user).toContain("### CI/CD");
		expect(user).toContain("### Docker/Docker Volumes");
		expect(user).toMatch(/- Systems\/OS: .*Process Scheduling/); // exists, but isn't a recent note
		expect(user).not.toContain("### Systems/OS/Process Scheduling");
		expect(user).toContain("- Kubernetes");
		expect(user).toContain("Focus this month: databases");
	});
	it("only lets the model pick recent notes as source", () => {
		expect(JSON.stringify(topicSchema(input.recent))).toContain('"enum":["Docker/Docker Volumes"]');
	});
	it("fixes the mix of 5 close, 2 deeper and 1 wildcard", () => {
		const kinds = JSON.stringify(topicSchema(input.recent)).match(/"enum":\["(close|deeper|wildcard)"\]/g)!;
		expect(kinds.map((k) => k.slice(9, -2)).join(" ")).toBe("close close close close close deeper deeper wildcard");
	});
});

describe("validation", () => {
	const validate = (...items: unknown[]) => validateTopics(items, input);
	it("keeps a good topic and adds the source path", () => {
		expect(validate(topic()).topics[0]).toMatchObject({ title: "Bind Mounts", source: "Docker Volumes", sourcePath: "Tech/Docker/Docker Volumes.md" });
	});
	it.each([
		[topic({ summary: " " }), "Missing summary"],
		[topic({ question: 5 }), "Missing question"],
		[topic({ kind: "other" }), "Unknown kind"],
		[topic({ source: "Podman" }), "Source is not a recent note"],
		[topic({ title: "docker-volumes" }), "You already have this note"],
		[topic({ title: "KUBERNETES" }), "You rejected this topic"],
		[null, "Missing title, summary, reason, question"],
	])("drops a bad topic", (item, reason) => {
		const result = validate(item);
		expect(result.topics).toEqual([]);
		expect(result.dropped[0]!.reason).toBe(reason);
	});
	it("keeps C++ when only C exists, and drops repeats", () => {
		const result = validate(topic({ title: "C++" }), topic({ title: "c++" }));
		expect(result.topics.map((t) => t.title)).toEqual(["C++"]);
		expect(result.dropped[0]!.reason).toBe("Suggested twice");
	});
	it("tells notes with the same title apart by folder", () => {
		const recent = ["Java", "JavaScript"].map((folder) => ({ title: "Arrays", folder, path: `Tech/${folder}/Arrays.md`, excerpt: "" }));
		const result = validateTopics([topic({ source: "JavaScript/Arrays" })], { ...input, recent });
		expect(result.topics[0]!.sourcePath).toBe("Tech/JavaScript/Arrays.md");
	});
	it("picks a mix of kinds, in the suggested order", () => {
		const all = ["close", "close", "close", "close", "close", "deeper", "deeper", "wildcard"].map((kind, i) => ({ kind, title: `${i}` }));
		const titles = (list: object[]) => pickTopics(list as Suggestion[], 5).map((t) => t.title).join("");
		expect(titles(all)).toBe("01257");
		expect(titles(all.slice(5))).toBe("567");
	});
	it("rejects unusable answers", () => {
		for (const raw of ["", "Sure!", "[]", "null", '{"topics": []}', '{"topics": [{']) {
			expect(() => parseTopics(raw)).toThrow(BadAnswerError);
		}
		expect(parseTopics('```json\n{"topics":[1]}\n```')).toEqual([1]);
	});
});
