import { Modal, Setting, type App } from "obsidian";
import { CONFIG } from "./config";
import type { Suggestion } from "./prompt";
import type { PendingRefill } from "./state";

/** Lists the suggestions with checkboxes, and what was dropped. Only opened by a click. */
export class PreviewModal extends Modal {
	private selected: Set<Suggestion>;

	constructor(
		app: App,
		private pending: PendingRefill,
		private actions: {
			create: (topics: Suggestion[]) => Promise<void>;
			closed: () => Promise<void>;
		},
	) {
		super(app);
		this.selected = new Set(pending.topics.slice(0, CONFIG.batchMax));
	}

	onOpen(): void {
		const { contentEl, pending } = this;
		this.setTitle("What to learn next");

		if (pending.topics.length === 0) {
			contentEl.createEl("p", { text: "Every suggestion was dropped this time." });
		}
		for (const topic of pending.topics) this.addTopic(topic);

		if (pending.dropped.length > 0) {
			const details = contentEl.createEl("details", { cls: "learn-next-dropped" });
			details.open = pending.topics.length === 0;
			details.createEl("summary", { text: `Dropped (${pending.dropped.length})` });
			const list = details.createEl("ul");
			for (const { title, reason, match, score } of pending.dropped) {
				let text = `${title}: ${reason}`;
				if (match) text += ` (${match}${score === undefined ? "" : `, ${score.toFixed(2)}`})`;
				list.createEl("li", { text });
			}
		}

		if (pending.topics.length > 0) {
			new Setting(contentEl).addButton((button) => {
				const update = (): void => {
					const count = this.selected.size;
					button.setButtonText(`Create ${count} page${count === 1 ? "" : "s"}`).setDisabled(count === 0);
				};
				update();
				button.setCta().onClick(() => {
					// Keep the suggested order, whatever order they were checked in.
					const topics = pending.topics.filter((t) => this.selected.has(t));
					this.close();
					void this.actions.create(topics);
				});
				contentEl.addEventListener("change", update);
			});
		}
	}

	onClose(): void {
		this.contentEl.empty();
		void this.actions.closed();
	}

	private addTopic(topic: Suggestion): void {
		const label = this.contentEl.createEl("label", { cls: "learn-next-topic" });
		const checkbox = label.createEl("input", { type: "checkbox" });
		checkbox.checked = this.selected.has(topic);
		// Runs before the "change" listener on contentEl, because the event bubbles up.
		checkbox.addEventListener("change", () => {
			if (checkbox.checked) this.selected.add(topic);
			else this.selected.delete(topic);
		});
		const text = label.createDiv();
		text.createEl("strong", { text: topic.title });
		text.createEl("small", { text: `${topic.kind}, from ${topic.source}`, cls: "learn-next-muted" });
		text.createDiv({ text: topic.summary });
		text.createDiv({ text: topic.reason, cls: "learn-next-muted" });
	}
}
