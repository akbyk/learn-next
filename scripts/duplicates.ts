/**
 * Scores hand-written suggestions against the fixture notes with the real
 * embedding model, to see whether duplicateThreshold separates them.
 * Run with: npm run smoke:duplicates
 */
import { CONFIG } from "../src/config";
import { dropDuplicates, EmbeddingStore } from "../src/embeddings";
import { Ollama } from "../src/ollama";
import type { Suggestion } from "../src/prompt";
import { fixtureVault } from "../tests/fakeVault";
import { http } from "./http";

const cases: [string, string, string][] = [
	["duplicate", "Docker Persistent Volumes", "Storage managed by Docker that keeps data after a container is removed."],
	["duplicate", "B-tree Indexes in Postgres", "The default PostgreSQL index structure for equality and range queries."],
	["duplicate", "JSON Web Tokens", "Signed tokens that carry claims so a server can authenticate requests without a session."],
	["duplicate", "ACID and Isolation Levels", "Guarantees that define how concurrent database transactions affect each other."],
	["new", "Bind Mounts", "A way to expose a host directory directly inside a container."],
	["new", "Write-Ahead Logging", "Recording changes in a log before applying them to data files."],
	["new", "TCP BBR", "A congestion control algorithm that models bandwidth and round-trip time."],
	["new", "TLB Shootdown", "Invalidating cached address translations on other cores after a page table change."],
	["new", "Backpropagation", "Computing gradients of a loss through a network with the chain rule."],
	["new", "OAuth 2.0", "A protocol for granting an application limited access to a user's resources."],
];

const ollama = new Ollama(http);
const embed = (texts: string[]) => ollama.embed(texts);
const store = new EmbeddingStore({
	vault: fixtureVault(Date.now()), embed,
	load: async () => null, save: async () => {}, onModelChange: async () => {},
});
CONFIG.duplicateThreshold = -1; // "drop" everything, so every topic gets a score
const topics = cases.map(([, title, summary]) => ({ title, summary }) as Suggestion);
const { dropped } = await dropDuplicates(topics, [], store, embed);
dropped.forEach(({ title, match, score }, i) => {
	console.log(`${score!.toFixed(3)}  ${cases[i]![0].padEnd(9)}  ${title} ~ ${match}`);
});
console.log("\nClosest fixture notes:");
for (const { a, b, score } of store.closestPairs(5)) console.log(`${score.toFixed(3)}  ${a} ~ ${b}`);
