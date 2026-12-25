import { Notice } from "obsidian";

/** A notice with two buttons that stays until answered. Clicking it away counts as no. */
export function askInNotice(question: string, yes: string, no: string): Promise<boolean> {
	return new Promise((resolve) => {
		const notice = new Notice(question, 0);
		// Clicking anywhere on a notice closes it, so this also covers dismissing it.
		notice.containerEl.addEventListener("click", () => resolve(false));
		const buttons = notice.messageEl.createDiv({ cls: "learn-next-notice-buttons" });
		buttons.createEl("button", { text: yes, cls: "mod-cta" }).addEventListener("click", () => resolve(true));
		buttons.createEl("button", { text: no });
	});
}

/** A notice that stays until it's clicked, and then does something. */
export function clickableNotice(text: string, onClick: () => void): Notice {
	const notice = new Notice(text, 0);
	notice.containerEl.addEventListener("click", onClick);
	return notice;
}
