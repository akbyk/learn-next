/**
 * Sends the real prompt to local Ollama, using the fixture notes, and writes
 * the raw and validated topics to smoke-output.md.
 *
 *   npm run smoke                       the model from config.ts, with think off and on
 *   npm run smoke -- --think=false      only one setting, which is a lot faster
 *   npm run smoke -- --model=llama3.1:8b --runs=3
 */
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { CONFIG } from "../src/config";
import { Ollama } from "../src/ollama";
import { buildPrompt, parseTopics, topicSchema, validateTopics } from "../src/prompt";
import { collectInput } from "../src/recent";
import { fixtureVault } from "../tests/fakeVault";
import { http } from "./http";

const { values: args } = parseArgs({
	options: {
		model: { type: "string", default: CONFIG.chatModel },
		think: { type: "string" },
		runs: { type: "string", default: "1" },
	},
});
const { model } = args;
const runs = Number(args.runs);
const thinkSettings = args.think === undefined ? [false, true] : [args.think === "true"];
const now = Date.now();
const input = await collectInput(fixtureVault(now), now, ["Kubernetes"], "");
const prompt = buildPrompt(input);
const ollama = new Ollama(http);

let out = `# Smoke test: ${model}\n\nWould you study at least 4 of the 8 topics?\n`;
let failed = false;
for (const think of thinkSettings) {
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
		writeFileSync("smoke-output.md", out); // after every run, so a stopped test still leaves something
	}
}
console.log("Wrote smoke-output.md");
if (failed) process.exitCode = 1;
