# EPUB Reader（Antigravity 伴讀外掛）

> [!NOTE]
> **本專案為個人測試與開發用途**。
> 目前主要在 macOS（Apple Silicon）環境下開發與自用測試，介面、資料庫結構與工具參數仍可能隨時調整，不保證向後相容或完整跨平台支援，歡迎自由試用與修改。

一套搭配 [Google Antigravity](https://antigravity.google/) 使用的本機 AI EPUB 伴讀 Plugin（MCP App + Preact + Node.js 內建 `node:sqlite`）。

## 主要功能

- **橫向書房與系列管理**：支援拖曳匯入本機 `.epub` 與公版書搜尋；提供「繼續閱讀」、自訂書架分類、拖曳整理、3D 系列盒裝與快速縮圖快取。
- **三模式中英雙語閱讀**：支援純原文、中英對照、譯文檢視（每本書獨立記憶雙語開關），並可由 Antigravity 逐章翻譯寫入本機資料庫。
- **多則引用／備註一次提問**：反白選字後可先點「引用」或「備註」加入待提問清單，即時同步成 Antigravity 對話輸入框的原生引用標籤（pill），支援多則勾選、編輯後一次發問。
- **系列共享詞彙表**：同一系列書籍可共用人物、地名與專有名詞譯名，翻譯與伴讀自動維持一致。
- **50k 詞頻生字高亮與字典**：使用 CSS Highlight API 標示進階詞彙，點擊即查英英字典並收錄至生字本。
- **防劇透 AI 伴讀與筆記**：AI 僅讀取目前章節之前的進度摘要，支援段落筆記釘選、四色螢光筆劃線與 Markdown 匯出。
- **本機 MLX 有聲書（選配）**：Apple Silicon 可選配 `mlx-audio`（Kokoro-82M / Qwen3-TTS）進行離線語音朗讀。

## 環境需求

- **Google Antigravity**
- **Node.js >= 22**（使用內建 `node:sqlite`）
- **macOS / Linux**（啟動腳本為 `bash`；Windows 使用者需透過 WSL）
- **選配（本機 MLX 有聲書）**：Apple Silicon Mac、Python 3.10+、`ffmpeg`

## 安裝方式（從原始碼建置）

```bash
git clone https://github.com/vichsu-404/epub-reader.git
cd epub-reader
npm ci
npm run deploy
```

`npm run deploy` 會自動執行以下步驟：
1. 將前端 UI 打包成單檔 `dist/app.html`（Preact + `vite-plugin-singlefile`）。
2. 將 MCP Server 打包成單檔 `dist/server.mjs`（esbuild，執行時不需 `node_modules`）。
3. 同步靜態資源至 `plugin-bundle/`，並安裝到 `~/.gemini/config/plugins/epub-reader/`。

安裝完成後，Antigravity 會自動偵測並載入 `epub-reader` plugin（若先前已有開啟中的對話，可重啟 MCP Server 或開新對話生效）。

> **個人資料存放位置**：匯入的 EPUB、翻譯、劃線與筆記都儲存在 Antigravity 分配的 `${PLUGIN_DATA}` 目錄中，不會寫入此專案資料夾。

## 選配：啟用本機 MLX 有聲書（Apple Silicon）

如果不安裝 Python 環境，其餘所有閱讀、翻譯、字典與 AI 伴讀功能皆可正常運作。

若要啟用本機離線朗讀：

```bash
# 1. 安裝 ffmpeg（macOS Homebrew）
brew install ffmpeg

# 2. 在專案根目錄建立 Python 虛擬環境並安裝依賴
python3 -m venv .venv
.venv/bin/pip install mlx-audio soundfile numpy espeakng-loader

# 3. 重新部署（會自動將 .venv 連結至已安裝的 plugin 目錄）
npm run deploy
```

也可以改用環境變數 `EPUB_READER_PYTHON` 指定既有的 Python 執行檔路徑。

## 常用開發指令

```bash
npm run typecheck      # TypeScript 型別檢查
npm test               # 執行單元與整合測試
npm run build          # 僅編譯 UI 與 MCP Server 至 dist/
npm run deploy:bundle  # 編譯並同步至 plugin-bundle/（不寫入 ~/.gemini/config/plugins/）
npm run deploy         # 編譯、同步並安裝到本機 Antigravity plugins 目錄
```

## 移除外掛

可在 Antigravity 的 **Customizations** 頁面停用或移除 `EPUB Reader`，或直接刪除已安裝目錄：

```bash
rm -rf ~/.gemini/config/plugins/epub-reader
```
