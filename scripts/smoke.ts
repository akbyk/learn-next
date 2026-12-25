/**
 * Sends the real prompt to local Ollama, using the fixture notes, and writes
 * the raw and validated topics to smoke-output.md.
 *
 *   npm run smoke               the model from config.ts, with think on and off
 *   npm run smoke -- <model>    another installed model
 *   npm run smoke -- <model> 3  repeat each setting 3 times
 */
import { writeFileSync } from "node:fs";
import { CONFIG } from "../src/config";
import { Ollama, type Http } from "../src/ollama";
import { buildPrompt, parseTopics, topicSchema, validateTopics } from "../src/prompt";
import { collectInput } from "../src/recent";
import { fixtureVault } from "../tests/fakeVault";

const http: Http = async ({ url, ...init }) => {
	const response = await fetch(url, init);
	return { status: response.status, text: await response.text() };
};

const model = process.argv[2] ?? CONFIG.chatModel;
const runs = Number(process.argv[3] ?? 1);
const now = Date.now();
const input = await collectInput(fixtureVault(now), now, ["Kubernetes"], "");
const prompt = buildPrompt(input);
const ollama = new Ollama(http);

let out = `# Smoke test: ${model}\n\nWould you study at least 4 of the 8 topics?\n`;
let failed = false;
for (const think of [false, true]) {
	for (let run = 1; run <= runs; run++) {
		const start = Date.now();
		const name = `think: ${think}, run ${run}`;
		out += `\n## ${name}\n\n`;
		let raw = "";
		try {
			raw = await ollama.generate(prompt, topicSchema(input.recent), { model, think });
			const seconds = ((Date.now() - start) / 1000).toFixed(1);
			const { topics, dropped } = validateTopics(parseTopics(raw), input);
			console.log(`${name}: valid JSON, ${topics.length} kept, ${dropped.length} dropped, ${seconds} s`);
			out += `Valid JSON in ${seconds} s. ${topics.length} kept, ${dropped.length} dropped.\n\n`;
			for (const t of topics) {
				out += `- **${t.title}** (${t.kind}, from ${t.source})\n  - ${t.summary}\n  - Why: ${t.reason}\n  - Question: ${t.question}\n`;
			}
			for (const d of dropped) out += `- Dropped: ${d.title}. ${d.reason}${d.match ? `: ${d.match}` : ""}\n`;
		} catch (error) {
			failed = true;
			const message = error instanceof Error ? error.message : String(error);
			console.log(`${name}: FAILED after ${((Date.now() - start) / 1000).toFixed(1)} s. ${message}`);
			out += `Failed: ${message}\n`;
		}
		out += `\n<details><summary>Raw answer</summary>\n\n\`\`\`json\n${raw}\n\`\`\`\n\n</details>\n`;
	}
}
writeFileSync("smoke-output.md", out);
console.log("Wrote smoke-output.md");
if (failed) process.exitCode = 1;
