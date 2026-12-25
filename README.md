# Learn Next

An Obsidian plugin that keeps the next few learning topics ready. When no `#learn` pages are left in your tech folder, it suggests new topics based on the notes you edited recently, creates up to 5 starter pages next to the notes that inspired them, and keeps the current one in Todoist.

Note text only goes to Ollama on your own computer. Todoist gets a page title and a link.

## Requirements

- Obsidian 1.8.7 or newer, on desktop
- [Ollama](https://ollama.com), running, with both models:

  ```
  ollama pull qwen3.5:4b
  ollama pull embeddinggemma
  ```

- A folder called `Tech` in the vault, with one topic per note. Subfolders by subject, like `Tech/Java` and `Tech/Docker`, are used too
- Optional: a Todoist project called `Grimoire`

The names and all other constants are in `src/config.ts`. Rebuild after changing them.

## Install

1. Build it:

   ```
   npm install
   npm run build
   ```

2. Create the folder `<vault>/.obsidian/plugins/learn-next/` and copy `main.js`, `manifest.json` and `styles.css` into it. Try a test vault first.
3. In Obsidian, open Settings → Community plugins, turn community plugins on, reload the list and enable **Learn Next**.
4. Optional: in the plugin's settings, add your Todoist API token and a focus for the month.

To update, build again, copy the same three files, and turn the plugin off and on.

`data.json` in the plugin folder holds the Todoist token as plain text. Keep it out of git, and remember that it is synced along with `.obsidian`. `embeddings.json` can be deleted at any time.

## Use

A refill runs by itself about a minute after the last `#learn` page is gone. It works in the background and can take 10 minutes on a slow computer. The new pages then appear in the folders of the notes that inspired them.

| You do | What happens |
|---|---|
| Remove `#learn` from a page | It counts as finished: the note that inspired it gets a link, and its task is completed |
| Delete a page | The topic won't be suggested again |
| Move a page out of the folder | The plugin stops tracking it |

Each takes effect after a minute, so you can undo it.

To get more pages at any time, also while you still have some, click the graduation cap in the left sidebar strip.

If you delete several pages at once, a notice asks whether you meant to, in case it was a sync problem.

Commands: **Refill now** (same as the button), **Open related notes** and **Show closest notes** (logs similarity scores, to tune the duplicate threshold).

## Development

| Command | Purpose |
|---|---|
| `npm run dev` | Watch build |
| `npm run build` | Type-check and production build |
| `npm test` | Unit tests, no network |
| `npm run smoke` | Send the real prompt to Ollama with the fixture notes, results in `smoke-output.md` |
| `npm run smoke:duplicates` | Score example topics against the fixture notes |
