/** Everything tunable lives here. The settings tab only has the token and the monthly focus. */
export const CONFIG = {
	techFolder: "Tech",
	recentDays: 14,
	recentMin: 3, // fewer than this: use the fallback
	recentFallback: 10, // most recently edited notes
	recentMax: 15,
	batchMax: 5,
	confirmDelayMs: 60_000,
	embedDebounceMs: 30_000,
	duplicateThreshold: 0.85,
	ollamaUrl: "http://localhost:11434",
	chatModel: "qwen3.5:4b",
	embedModel: "embeddinggemma",
	todoistProject: "Grimoire",
};
