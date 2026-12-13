# EPUB Reader (Antigravity Plugin)

> [!NOTE]
> **Personal / Experimental Project**
> This repository is built primarily for personal testing and development on macOS (Apple Silicon). UI layouts, database schemas, and MCP tool parameters may change at any time without backwards-compatibility or cross-platform guarantees. Feel free to explore, fork, or adapt it for your own workflow.

A local AI-assisted EPUB reading studio for [Google Antigravity](https://antigravity.google/), built as an MCP App with Preact and Node.js built-in `node:sqlite`.

## Features

- **Horizontal Bookshelf & Series Management**: Drag-and-drop local `.epub` import and public-domain book search (Gutendex), with Continue Reading, custom drag-and-drop shelves, 3D series box-sets, and fast thumbnail caching.
- **3-Mode Bilingual Reading**: Switch between original text, bilingual side-by-side/inline view, and translation-only view (persisted per book), with live chapter-by-chapter AI translation saved to SQLite.
- **Multi-Quote & Comment Batch Asking**: Highlight passages to queue quotes or inline comments without sending immediately. Checked items sync live as native Antigravity composer context pills (`updateModelContext`) and can be reviewed, toggled, and sent together in one turn.
- **Shared Series Glossary**: Keep character names, places, and terminology consistent across books in the same series; automatically injected into AI reading and translation prompts.
- **50k Word-Frequency Highlighting & Dictionary**: Uses the CSS Highlight API to subtly mark advanced vocabulary, with one-click English-English lookup and a personal vocabulary notebook.
- **Anti-Spoiler AI Companion & Notes**: Reading context strictly includes summaries from prior chapters only. Supports pinned paragraph notes, four-color highlights, and Markdown export.
- **Local MLX Audiobooks (Optional)**: Offline neural TTS on Apple Silicon via `mlx-audio` (Kokoro-82M / Qwen3-TTS).

## Requirements

- **Google Antigravity**
- **Node.js >= 22** (required for built-in `node:sqlite`)
- **macOS / Linux** (the launcher script uses `bash`; Windows requires WSL)
- **Optional (Local MLX Audiobooks)**: Apple Silicon Mac, Python 3.10+, `ffmpeg`

## Installation (Build from Source)

```bash
git clone https://github.com/vichsu-404/epub-reader.git
cd epub-reader
npm ci
npm run deploy
```

`npm run deploy` automatically:
1. Bundles the Preact frontend into a single self-contained `dist/app.html` (`vite-plugin-singlefile`).
2. Bundles the MCP server into a standalone `dist/server.mjs` (`esbuild`, zero runtime `node_modules` required).
3. Syncs runtime assets to `plugin-bundle/` and installs the plugin into `~/.gemini/config/plugins/epub-reader/`.

Antigravity automatically discovers and loads the plugin once installed (for an already-open conversation, refresh MCP servers or start a new conversation).

> **User Data Storage**: Imported EPUB files, translations, highlights, and notes are stored in Antigravity's `${PLUGIN_DATA}` directory, completely separate from this repository.

## Optional: Enable Local MLX Audiobooks (Apple Silicon)

All reading, bilingual translation, dictionary, and AI companion features work without Python. To enable offline MLX audiobook narration:

```bash
# 1. Install ffmpeg (macOS Homebrew)
brew install ffmpeg

# 2. Create a Python virtual environment at the repo root and install dependencies
python3 -m venv .venv
.venv/bin/pip install mlx-audio soundfile numpy espeakng-loader

# 3. Re-deploy (automatically symlinks .venv into the installed plugin directory)
npm run deploy
```

Alternatively, point `EPUB_READER_PYTHON` to an existing Python executable with `mlx-audio` installed.

## Development Scripts

```bash
npm run typecheck      # TypeScript type checking
npm test               # Run unit and integration tests
npm run build          # Build UI and MCP server into dist/
npm run deploy:bundle  # Build and sync plugin-bundle/ without touching ~/.gemini/config/plugins/
npm run deploy         # Build, sync, and install to the local Antigravity plugins directory
```

## Uninstall

Disable or uninstall **EPUB Reader** from Antigravity's **Customizations** page, or remove the installed plugin directory directly:

```bash
rm -rf ~/.gemini/config/plugins/epub-reader
```
