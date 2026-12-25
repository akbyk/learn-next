/** Just enough of Obsidian to run main.ts in tests. It shows nothing and proves nothing about the UI. */
import { FakeVault } from "./fakeVault";

type Handler = (...args: unknown[]) => void;

class Events {
	private handlers = new Map<string, Handler[]>();
	on(name: string, handler: Handler): string {
		this.handlers.set(name, [...(this.handlers.get(name) ?? []), handler]);
		return name;
	}
	trigger(name: string, ...args: unknown[]): void {
		for (const handler of this.handlers.get(name) ?? []) handler(...args);
	}
}

export class TFile {
	extension = "md";
	constructor(public path: string, public stat: { size: number; mtime: number; ctime: number }) {}
	get basename(): string {
		return this.path.slice(this.path.lastIndexOf("/") + 1).replace(/\.md$/, "");
	}
}
export class TFolder {}

export class FakeApp {
	notes = new FakeVault();
	adapterFiles = new Map<string, string>();
	leaves: unknown[] = [];
	private file = (path: string): TFile => {
		const { text, mtime } = this.notes.files.get(path)!;
		return new TFile(path, { size: text.length, mtime, ctime: 0 });
	};
	vault = Object.assign(new Events(), {
		configDir: ".obsidian",
		getName: () => "Test",
		getMarkdownFiles: () => [...this.notes.files.keys()].map(this.file),
		getAbstractFileByPath: (path: string) =>
			["Tech", "Tech/Docker"].includes(path) ? new TFolder() : this.notes.files.has(path) ? this.file(path) : null,
		cachedRead: (file: TFile) => this.notes.read(file.path),
		create: async (path: string, text: string) => {
			await this.notes.create(path, text);
			this.vault.trigger("create", this.file(path));
			this.metadataCache.trigger("changed", this.file(path));
		},
		process: async (file: TFile, change: (text: string) => string, options: { mtime: number }) => {
			this.notes.put(file.path, change(this.notes.text(file.path)), options.mtime);
			this.metadataCache.trigger("changed", this.file(file.path));
		},
		adapter: {
			exists: async (path: string) => this.adapterFiles.has(path),
			read: async (path: string) => this.adapterFiles.get(path)!,
			write: async (path: string, text: string) => void this.adapterFiles.set(path, text),
		},
	});
	metadataCache = Object.assign(new Events(), {
		getFileCache: (file: TFile) => {
			const note = this.notes.note(file.path)!;
			return {
				tags: note.isLearn ? ["#learn"] : [],
				headings: [{ level: 1, heading: note.title }],
				frontmatter: { "learn-id": note.learnId },
			};
		},
		fileToLinktext: (file: TFile) => file.basename,
	});
	workspace = Object.assign(new Events(), {
		onLayoutReady: (callback: () => void) => callback(),
		getLeavesOfType: () => [],
	});
	edit(path: string, text: string): void {
		this.notes.put(path, text, Date.now());
		this.metadataCache.trigger("changed", this.file(path));
	}
	remove(path: string): void {
		const file = this.file(path);
		this.notes.files.delete(path);
		this.vault.trigger("delete", file);
	}
}

export const getAllTags = (cache: { tags: string[] }): string[] => cache.tags;

export const notices: string[] = [];
export class Notice {
	containerEl = { addEventListener: () => {} };
	constructor(message: string) {
		notices.push(message);
	}
}

const element = { addClass() {}, setText() {}, toggle() {} };

export class Plugin {
	commands = new Map<string, () => void>();
	stored: unknown = null;
	private cleanups: (() => void)[] = [];
	constructor(public app: FakeApp, public manifest: object) {}
	loadData = async (): Promise<unknown> => structuredClone(this.stored);
	saveData = async (data: unknown): Promise<void> => void (this.stored = structuredClone(data));
	addCommand(c: { id: string; callback: () => void }): void {
		this.commands.set(c.id, c.callback);
	}
	addStatusBarItem = (): object => element;
	ribbon: (() => void)[] = [];
	addRibbonIcon(_icon: string, _title: string, callback: () => void): void {
		this.ribbon.push(callback);
	}
	addSettingTab(): void {}
	registerView(): void {}
	registerEvent(): void {}
	registerDomEvent(): void {}
	register(cleanup: () => void): void {
		this.cleanups.push(cleanup);
	}
	unload(): void {
		for (const cleanup of this.cleanups) cleanup();
	}
}
export class PluginSettingTab {}
export class Setting {}
export class Modal {}
export class ItemView {}
export class MarkdownView {}
export const Keymap = {};

type Request = { url: string; body?: string };
export const server = { handle: (_request: Request): { status: number; text: string } => ({ status: 500, text: "" }) };
export const requestUrl = async (request: Request): Promise<{ status: number; text: string }> => server.handle(request);
