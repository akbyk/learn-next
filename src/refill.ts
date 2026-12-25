import { CONFIG } from "./config";
import type { CheckResult } from "./learnPages";
import { OllamaUnreachableError } from "./ollama";
import {
	BadAnswerError,
	buildPrompt,
	parseTopics,
	topicSchema,
	validateTopics,
	type Suggestion,
} from "./prompt";
import { collectInput } from "./recent";
import type { LearnNextData, PendingRefill } from "./state";
import type { VaultPort } from "./vault";

export interface RefillDeps {
	vault: VaultPort;
	data: LearnNextData;
	save: () => Promise<void>;
	now: () => number;
	/** Asks the chat model and returns its raw answer. */
	generate: (prompt: { system: string; user: string }, schema: object) => Promise<string>;
	/** Drops topics that mean the same as something known. */
	dropDuplicates: (topics: Suggestion[]) => Promise<PendingRefill>;
	/** Suggestions are waiting for a review. */
	notifyReady: (pending: PendingRefill) => void;
	notifyError: (message: string) => void;
	/** The running state or the pending suggestions changed, so the status bar should too. */
	onChange: () => void;
}

/** Runs refills, one at a time, by command or when no #learn pages are left. */
export class Refiller {
	running = false;
	private trigger = new RefillTrigger();
	/** The suggestions Alaz was already told about in this session. */
	private announced: PendingRefill | null = null;

	constructor(private deps: RefillDeps) {}

	/** Starts a refill if one is due. Returns when to check again, if waiting. */
	onCheck(check: CheckResult): number | null {
		const { due, nextCheckAt } = this.trigger.decide(check, this.deps.now());
		if (due && !this.running) {
			const { pending } = this.deps.data;
			if (pending && pending.topics.length > 0 && pending !== this.announced) {
				// Left over from an earlier session. Offer these before making new ones.
				this.announce(pending);
			} else {
				void this.run(false);
			}
		}
		return nextCheckAt;
	}

	/** Makes new suggestions. Replaces earlier ones only if it succeeds. */
	async run(manual: boolean): Promise<void> {
		const { data, save, notifyError, onChange } = this.deps;
		if (this.running) {
			if (manual) notifyError("Already looking for topics.");
			return;
		}
		this.running = true;
		onChange();
		try {
			const pending = await this.makeSuggestions();
			data.pending = pending;
			await save();
			if (pending.topics.length === 0) this.trigger.stopForSession();
			else if (manual) this.trigger.resume();
			this.announce(pending);
		} catch (error) {
			// Automatic refills try again after a restart, so there is only one notice.
			this.trigger.stopForSession();
			if (!(error instanceof OllamaUnreachableError)) console.error("Learn Next: refill failed", error);
			notifyError(error instanceof Error ? error.message : String(error));
		} finally {
			this.running = false;
			onChange();
		}
	}

	private announce(pending: PendingRefill): void {
		this.announced = pending;
		this.deps.notifyReady(pending);
	}

	private async makeSuggestions(): Promise<PendingRefill> {
		const { vault, data, now, generate } = this.deps;
		if (!vault.techFolderExists()) throw new Error(`The "${CONFIG.techFolder}" folder is missing.`);
		const rejectedTitles = data.rejected.map((r) => r.title);
		const input = await collectInput(vault, now(), rejectedTitles, data.settings.focus);
		if (input.recent.length === 0) {
			throw new Error(`No notes in "${CONFIG.techFolder}" to base topics on yet.`);
		}

		const ask = async (): Promise<unknown[]> =>
			parseTopics(await generate(buildPrompt(input), topicSchema(input.recent)));
		let raw: unknown[];
		try {
			raw = await ask();
		} catch (error) {
			if (!(error instanceof BadAnswerError)) throw error;
			raw = await ask(); // one retry, and a second bad answer is an error
		}
		const valid = validateTopics(raw, input);
		const unique = await this.deps.dropDuplicates(valid.topics);
		return { topics: unique.topics, dropped: [...valid.dropped, ...unique.dropped] };
	}
}

/**
 * Decides when a refill starts by itself. It looks at the state (no #learn pages
 * left), not at the event that caused it, so a missed or failed refill can still happen later.
 */
export class RefillTrigger {
	private zeroSince: number | null = null;
	/** This time without pages already led to a refill. Reset when there are pages again. */
	private handled = false;
	/** Set after a failure or a useless result: no automatic refills until restart or a manual one. */
	private stopped = false;

	/** Returns whether to refill now, and otherwise when to look again. */
	decide(check: CheckResult, now: number): { due: boolean; nextCheckAt: number | null } {
		const wait = { due: false, nextCheckAt: null };
		if (check.count === null) {
			this.zeroSince = null;
			return wait;
		}
		if (check.count > 0) {
			this.zeroSince = null;
			this.handled = false;
			return wait;
		}
		this.zeroSince ??= now;
		if (this.handled || this.stopped) return wait;
		const dueAt = this.zeroSince + CONFIG.confirmDelayMs;
		if (now < dueAt) return { due: false, nextCheckAt: dueAt };
		// Finish or reject the last page first, so the refill knows about it.
		if (!check.settled) return wait;
		this.handled = true;
		return { due: true, nextCheckAt: null };
	}

	stopForSession(): void {
		this.stopped = true;
	}

	/** After a successful manual refill, automatic ones may run again. */
	resume(): void {
		this.stopped = false;
		this.handled = true;
	}
}
