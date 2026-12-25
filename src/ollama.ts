import { CONFIG } from "./config";

/** Minimal HTTP function: Obsidian's requestUrl in the plugin, fetch in the smoke test. */
export type Http = (request: {
	url: string;
	method: string;
	headers?: Record<string, string>;
	body?: string;
}) => Promise<{ status: number; text: string }>;

/** Ollama isn't running, or can't be reached. */
export class OllamaUnreachableError extends Error {}

export class Ollama {
	constructor(private http: Http) {}

	/** Returns the model's raw answer. */
	async generate(
		prompt: { system: string; user: string },
		schema: object,
		options: { model?: string; think?: boolean } = {},
	): Promise<string> {
		const answer = (await this.post("/api/chat", {
			model: options.model ?? CONFIG.chatModel,
			messages: [
				{ role: "system", content: prompt.system },
				{ role: "user", content: prompt.user },
			],
			stream: false,
			think: options.think ?? false,
			format: schema,
			// num_predict stops a model that keeps repeating itself. 8 topics need about 1000 tokens.
			options: { num_ctx: 8192, num_predict: 4096 },
			keep_alive: 0, // free the memory right after the refill
		})) as { message?: { content?: string } };
		return answer.message?.content ?? "";
	}

	/** Returns one vector per text, in the same order. */
	async embed(texts: string[]): Promise<number[][]> {
		if (texts.length === 0) return [];
		const answer = (await this.post("/api/embed", {
			model: CONFIG.embedModel,
			input: texts.map((text) => `task: sentence similarity | query: ${text}`),
			keep_alive: "1m",
		})) as { embeddings?: number[][] };
		if (answer.embeddings?.length !== texts.length) {
			throw new Error("Ollama returned an unexpected number of embeddings.");
		}
		return answer.embeddings;
	}

	private async post(path: string, body: object): Promise<unknown> {
		let response: { status: number; text: string };
		try {
			response = await this.http({
				url: CONFIG.ollamaUrl + path,
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			});
		} catch {
			throw new OllamaUnreachableError(`Can't reach Ollama at ${CONFIG.ollamaUrl}. Is it running?`);
		}
		if (response.status !== 200) {
			// Errors look like {"error": "model 'x' not found"}.
			let message = response.text.slice(0, 200);
			try {
				message = (JSON.parse(response.text) as { error?: string }).error ?? message;
			} catch {
				// Not JSON, so show the text as it is.
			}
			throw new Error(`Ollama: ${message}`);
		}
		return JSON.parse(response.text);
	}
}
