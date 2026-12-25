import { describe, expect, it } from "vitest";
import { cleanFilename, noteBody, noteTitle, titleKey } from "../src/text";
import { fixtureVault } from "./fakeVault";

describe("filenames", () => {
	it("replaces characters Obsidian or Windows can't use", () => {
		expect(cleanFilename("CI/CD")).toBe("CI-CD");
		expect(cleanFilename('a\\b:c*d?e"f<g>h|i#j^k[l]m')).toBe("a-b-c-d-e-f-g-h-i-j-k-l-m");
		expect(cleanFilename("C++")).toBe("C++");
	});
	it("avoids hidden files and trailing dots", () => {
		expect(cleanFilename(".NET Runtime")).toBe("NET Runtime");
		expect(cleanFilename("Wait... ")).toBe("Wait");
	});
	it("recovers the original title from the heading", () => {
		expect(noteTitle("CI-CD", "CI/CD")).toBe("CI/CD");
		expect(noteTitle("C-", "C#")).toBe("C#");
		expect(noteTitle("Docker", "Some other heading")).toBe("Docker");
	});
});

describe("title matching", () => {
	it("ignores case, spacing and punctuation", () => {
		expect(titleKey("Copy-on-Write")).toBe(titleKey("copy on write"));
		expect(titleKey("CI/CD")).toBe(titleKey("ci cd"));
	});
	it("keeps C, C++ and C# apart", () => {
		expect(new Set(["C", "C++", "C#"].map(titleKey)).size).toBe(3);
	});
	it("handles titles in other scripts", () => {
		expect(titleKey("Çizge Kuramı")).not.toBe(titleKey("izge Kuram"));
	});
});

describe("note body", () => {
	it("drops frontmatter and the top heading", () => {
		expect(noteBody("---\ntags: [os]\n---\n\n# Title\n\nText")).toBe("Text");
		expect(noteBody("---\r\ntags: [os]\r\n---\r\n# Title\r\nText")).toBe("Text");
	});
	it("keeps a horizontal rule in a note without frontmatter", () => {
		expect(noteBody("Above\n\n---\n\nBelow")).toBe("Above\n\n---\n\nBelow");
	});
	it("drops the starter block only on plugin pages", () => {
		const starter = "# T\n\n> **Why:** x\n> **Docs:** y\n\n**Question:** z?\n\nMine";
		expect(noteBody(`---\nlearn-id: 1\n---\n${starter}`)).toBe("Mine");
		expect(noteBody(starter)).toContain("Question");
	});
});

it("loads the fixtures", () => {
	const notes = fixtureVault(0).techNotes();
	expect(notes).toHaveLength(12);
	expect(notes.filter((n) => n.isLearn).map((n) => n.title)).toEqual(["Process Scheduling"]);
	expect(notes.map((n) => n.title)).toContain("CI/CD");
});
