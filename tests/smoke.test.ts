import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { parseHTML } from 'linkedom';

describe('v0.2 toolchain smoke test', () => {
  it('supports built-in node:sqlite DatabaseSync', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)');
    db.prepare('INSERT INTO items (name) VALUES (?)').run('hello');
    const row = db.prepare('SELECT name FROM items WHERE id = 1').get() as { name: string };
    expect(row.name).toBe('hello');
    db.close();
  });

  it('parses XHTML fragments with linkedom', () => {
    const { document } = parseHTML('<html><body><p>Hello <em>world</em></p></body></html>');
    expect(document.querySelector('p')?.textContent).toBe('Hello world');
  });
});
