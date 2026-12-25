/** Small text helpers shared by the page, prompt and embedding code. */

/** Turns a topic title into a safe filename, without the extension. */
export function cleanFilename(title: string): string {
	return title
		.replace(/[\\/:*?"<>|#^[\]]/g, "-")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 100)
		// Windows rejects trailing dots and spaces, and Obsidian hides files starting with a dot.
		.replace(/^[. ]+|[. ]+$/g, "");
}

/**
 * Key for comparing titles: ignores case, spacing and punctuation,
 * but keeps + and # so that C, C++ and C# stay different.
 */
export function titleKey(title: string): string {
	const key = title.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\p{M}+#]/gu, "");
	return key || title.trim().toLowerCase();
}

/** The note's title. "CI-CD.md" with the heading "CI/CD" is called "CI/CD". */
export function noteTitle(basename: string, heading: string | null | undefined): string {
	return heading && cleanFilename(heading) === basename ? heading.trim() : basename;
}

export function stripFrontmatter(text: string): string {
	return text.replace(/^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/, "");
}

/**
 * The text Alaz actually wrote: no frontmatter, no top heading (the title is
 * always sent separately), and no starter block on pages the plugin created.
 */
export function noteBody(text: string): string {
	const frontmatter = text.slice(0, text.length - stripFrontmatter(text).length);
	let body = stripFrontmatter(text).replace(/^\s*# .*(?:\r?\n|$)/, "");
	if (/^learn-id:/m.test(frontmatter)) {
		body = body
			.replace(/^> \*\*Why:\*\*.*$/m, "")
			.replace(/^> \*\*Docs:\*\*.*$/m, "")
			.replace(/^\*\*Question:\*\*.*$/m, "");
	}
	return body.trim();
}
