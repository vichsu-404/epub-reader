import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { inferSeriesFromTitle } from '../core/ingest/epub.ts';
import { MIGRATIONS } from './schema.ts';

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = NORMAL;
  `);
  runMigrations(db);
  return db;
}

export function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `);

  const applied = new Set<number>(
    (db.prepare('SELECT version FROM _migrations').all() as Array<{ version: number }>).map(
      (r) => r.version,
    ),
  );

  for (const mig of MIGRATIONS) {
    if (applied.has(mig.version)) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(mig.sql);
      db.prepare('INSERT INTO _migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        mig.version,
        mig.name,
        Date.now(),
      );
      if (mig.version === 2) {
        // Backfill series info from existing book titles
        const rows = db
          .prepare("SELECT book_id, title FROM books WHERE series_name = ''")
          .all() as Array<{ book_id: string; title: string }>;
        const upd = db.prepare(
          'UPDATE books SET series_name = ?, series_index = ? WHERE book_id = ?',
        );
        for (const r of rows) {
          const inferred = inferSeriesFromTitle(r.title);
          if (inferred.seriesName) {
            upd.run(inferred.seriesName, inferred.seriesIndex, r.book_id);
          }
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}
