import type { DatabaseSync } from 'node:sqlite';
import { getBookGuide, getBookMeta, getProgress, setBookSession } from '../../db/queries.ts';
import { guessStartChapter } from './books.ts';

export async function createDedicatedBookSession(
  db: DatabaseSync,
  params: {
    bookId: string;
    chapterIndex?: number;
    translateChapter?: boolean;
  },
) {
  const meta = getBookMeta(db, params.bookId, false);
  if (!meta) throw new Error(`Book not found: ${params.bookId}`);

  const prog = getProgress(db, params.bookId);
  const targetCh =
    typeof params.chapterIndex === 'number'
      ? params.chapterIndex
      : prog.chapterIndex > 0
      ? prog.chapterIndex
      : guessStartChapter(meta);
  const chTitle = meta.chapters[targetCh]?.title ?? `Chapter ${targetCh + 1}`;
  const shortTitle = meta.title.length > 44 ? `${meta.title.slice(0, 41)}...` : meta.title;
  const sessionTitle = `📖 ${shortTitle}`;
  const hasGuide = Boolean(getBookGuide(db, params.bookId));

  const tasks = [
    `1. 請先呼叫 open_epub_reader(bookId="${meta.bookId}", chapterIndex=${targetCh}${params.translateChapter ? ', bilingualMode=true' : ''}) 在右側幫我開啟這本書。`,
  ];
  if (!hasGuide) {
    tasks.push(
      `2. 用 get_chapter_text(bookId="${meta.bookId}", chapterIndex=0) 瀏覽前言／目錄，幫這本書整理一份「全書伴讀指南」並用 save_book_guide(bookId="${meta.bookId}") 存進導覽分頁。`,
    );
  }
  if (params.translateChapter) {
    tasks.push(
      `${tasks.length + 1}. 請呼叫 get_chapter_text(bookId="${meta.bookId}", chapterIndex=${targetCh}, startPara=0) 讀取「${chTitle}」的原文，翻譯成自然流暢的繁體中文，用 save_chapter_translations(bookId="${meta.bookId}", chapterIndex=${targetCh}, items=[{ paraIndex: 0, text: "..." }, ...]) 存起來。`,
    );
  } else {
    tasks.push(`${tasks.length + 1}. 幫我導讀「${chTitle}」的核心重點與關鍵單詞，準備開始一起讀。`);
  }
  const prompt = `這是《${meta.title}》的專屬伴讀對話。\n\n${tasks.join('\n')}`;

  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (lsAddr && csrf) {
    try {
      const body: Record<string, unknown> = {
        title: sessionTitle,
        tags: ['epub-reader', `book:${meta.bookId}`],
        prompt: [{ text: prompt }],
      };
      if (process.env.ANTIGRAVITY_PROJECT_ID) {
        body.projectId = process.env.ANTIGRAVITY_PROJECT_ID;
      }
      const res = await fetch(`http://${lsAddr}/product.v1.ConversationService/CreateConversation`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': csrf,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const data = (await res.json()) as { conversation?: { id?: string } };
        const convId = data?.conversation?.id ?? null;
        if (convId) {
          setBookSession(db, meta.bookId, convId, sessionTitle);
          return { ok: true, method: 'api', conversationId: convId, sessionTitle, prompt };
        }
      }
    } catch {
      // fall through
    }
  }

  return { ok: false, needsHostNewChat: true, sessionTitle, prompt };
}
