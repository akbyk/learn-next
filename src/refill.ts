import { CONFIG } from "./config";
import type { CheckResult } from "./learnPages";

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
