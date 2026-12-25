import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
	test: { include: ["tests/**/*.test.ts"] },
	// The obsidian package only has types. The real module exists only inside the app.
	resolve: { alias: { obsidian: fileURLToPath(new URL("./tests/obsidianStub.ts", import.meta.url)) } },
});
