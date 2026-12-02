import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import AdmZip from 'adm-zip';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { SCHEMA_VERSION, Vault } from '../src/main/db.js';

let tempDir;
let vault;

function newVault(dbPath = null) {
  return new Vault({
    dbPath: dbPath || path.join(tempDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'test'
  });
}

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(process.cwd(), '.test-tmp-threads-'));
  vault = newVault();
  vault.init();
  vault.saveEntry({
    date: '2026-10-02',
    title: 'Slow river',
    body: 'I walked to the river. The water was low. I stayed until the light went.'
  });
  vault.saveEntry({
    date: '2026-11-03',
    title: 'River again',
    body: 'The river was quiet today. I stayed a while.'
  });
});

afterEach(() => {
  vault.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

const LINKS = [
  {
    date: '2026-10-02',
    anchor: 'I walked to the river.',
    sentenceIndex: 1,
    note: 'the river as a place to slow down'
  }
];

describe('verified threads', () => {
  it('stores a verified link with its verification trace and returns both on the entry', () => {
    const trace = {
      tools: [{ name: 'search_entries_fts', args: { query: 'river' }, rows: 1 }],
      entriesChecked: 1,
      linksVerified: 1,
      dropped: 0,
      retries: 0,
      steps: [{ id: 'verify', label: 'Checked every quote', detail: '1 past page verified' }]
    };
    const saved = vault.saveThreads('2026-11-03', {
      question: 'What does the river give you that the week does not?',
      links: LINKS,
      trace
    });
    expect(saved.question).toBe('What does the river give you that the week does not?');
    expect(saved.links).toEqual([
      {
        date: '2026-10-02',
        anchor: 'I walked to the river.',
        note: 'the river as a place to slow down',
        provenance: 'model'
      }
    ]);
    expect(saved.trace).toEqual(trace);

    const entry = vault.getEntry('2026-11-03');
    expect(entry.threads.question).toBe(saved.question);
    expect(entry.threads.links).toHaveLength(1);
    expect(entry.threads.trace).toEqual(trace);
    expect(vault.getEntry('2026-10-02').threads.links).toEqual([]);
  });

  it('replaces the previous links for the same page', () => {
    vault.saveThreads('2026-11-03', { question: 'first?', links: LINKS });
    vault.saveThreads('2026-11-03', {
      question: 'second?',
      links: [{ date: '2026-10-02', anchor: 'The water was low.' }]
    });
    const threads = vault.getThreads('2026-11-03');
    expect(threads.question).toBe('second?');
    expect(threads.links.map((link) => link.anchor)).toEqual(['The water was low.']);
  });

  it('skips today, dangling dates, duplicates, and extra links', () => {
    const saved = vault.saveThreads('2026-11-03', {
      question: '',
      links: [
        { date: '2026-11-03', anchor: 'itself' },
        { date: '2020-01-01', anchor: 'gone' },
        { date: '2026-10-02', anchor: 'I walked to the river.' },
        { date: '2026-10-02', anchor: 'I walked to the river.' },
        { date: '2026-10-02', anchor: 'The water was low.' },
        { date: '2026-10-02', anchor: 'I stayed until the light went.' }
      ]
    });
    expect(saved.links).toHaveLength(2);
    expect(saved.links.map((link) => link.anchor)).toEqual([
      'I walked to the river.',
      'The water was low.'
    ]);
  });

  it('requires the source page to exist', () => {
    expect(() =>
      vault.saveThreads('2025-01-01', { question: 'q?', links: LINKS })
    ).toThrow();
  });

  it('removes links when either page is deleted', () => {
    vault.saveThreads('2026-11-03', { question: 'q?', links: LINKS });
    vault.deleteEntry('2026-10-02');
    expect(vault.getEntry('2026-11-03').threads.links).toEqual([]);

    vault.saveEntry({ date: '2026-10-02', title: 'Back', body: 'I walked to the river.' });
    vault.saveThreads('2026-11-03', { question: 'q?', links: LINKS });
    vault.deleteEntry('2026-11-03');
    expect(vault.getThreads('2026-10-02').links).toEqual([]);
  });

  it('clears links when the vault is purged', () => {
    vault.saveThreads('2026-11-03', { question: 'q?', links: LINKS });
    vault.purge({ confirm: 'PURGE' });
    vault.saveEntry({ date: '2026-11-03', title: 'New', body: 'A fresh page.' });
    expect(vault.getThreads('2026-11-03')).toEqual({ question: '', links: [] });
  });

  it('deletes links explicitly by page', () => {
    vault.saveThreads('2026-11-03', { question: 'q?', links: LINKS });
    expect(vault.deleteThreadsFor('2026-10-02').deleted).toBe(true);
    expect(vault.getThreads('2026-11-03').links).toEqual([]);
  });
});

describe('threads schema migration', () => {
  it('adds the threads table to a version 3 vault without losing pages', () => {
    vault.saveEntry({ date: '2026-10-01', title: 'Older', body: 'Kept.' });
    vault.close();

    const dbPath = path.join(tempDir, 'vault', 'lichen_journal.sqlite');
    const legacy = new Database(dbPath);
    legacy.exec('DROP TABLE threads; PRAGMA user_version = 3;');
    legacy.close();

    const reopened = newVault(dbPath);
    try {
      reopened.init();
      expect(reopened.getStats().schemaVersion).toBe(SCHEMA_VERSION);
      expect(reopened.getStats().schemaVersion).toBe(4);
      expect(reopened.getEntry('2026-10-01').body).toBe('Kept.');
      reopened.saveThreads('2026-10-01', { question: 'q?', links: [] });
      expect(reopened.getThreads('2026-10-01').links).toEqual([]);
    } finally {
      reopened.close();
      vault = reopened;
    }
  });

  it('includes verified threads in the export', async () => {
    vault.saveThreads('2026-11-03', {
      question: 'What does the river give you that the week does not?',
      links: LINKS,
      trace: { judge: 'jev', steps: [] }
    });
    const exportPath = path.join(tempDir, 'export.zip');
    await vault.exportToZip(exportPath);

    const zip = new AdmZip(exportPath);
    const metadata = JSON.parse(zip.readAsText('metadata.json'));
    expect(metadata.threads).toEqual([
      {
        source_date: '2026-11-03',
        target_date: '2026-10-02',
        anchor_sentence: 'I walked to the river.',
        note: 'the river as a place to slow down',
        provenance: 'model',
        question: 'What does the river give you that the week does not?'
      }
    ]);
    const entries = zip
      .getEntries()
      .filter((entry) => entry.entryName.startsWith('entries/'))
      .map((entry) => zip.readAsText(entry.entryName));
    const sourceMarkdown = entries.find((text) => text.includes('date: 2026-11-03'));
    expect(sourceMarkdown).toContain('## Threads');
    expect(sourceMarkdown).toContain('I walked to the river.');
    expect(sourceMarkdown).toContain('What does the river give you');
  });
});
