import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Vault } from '../src/main/db.js';
import {
  DEMO_ENTRY_COUNT,
  dateAtOffset,
  dateForOffset,
  seedMockJournal
} from '../src/main/dev-mock-data.js';

const tempDirs = [];

function makeVault() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lichen-mock-data-'));
  tempDirs.push(dir);
  const vault = new Vault({
    dbPath: path.join(dir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'test'
  });
  vault.init();
  return vault;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('developer demo journal', () => {
  const now = new Date(2026, 2, 15, 12, 0, 0, 0);

  it('converts relative offsets to local calendar dates', () => {
    expect(dateForOffset(now, 0)).toBe('2026-03-15');
    expect(dateForOffset(now, -1)).toBe('2026-03-14');
    expect(dateForOffset(now, -30)).toBe('2026-02-13');
    expect(dateAtOffset(now, 0)).toBe('2026-03-15');
    expect(dateAtOffset(now, 1)).toBe('2026-03-14');
    expect(dateAtOffset(now, 32)).toBe('2026-02-11');
  });

  it('seeds the demo entries and leaves today unfinished', () => {
    const vault = makeVault();
    const seeded = seedMockJournal(vault, { now });

    expect(seeded.count).toBe(DEMO_ENTRY_COUNT);
    expect(seeded.count).toBe(11);
    expect(new Set(seeded.dates).size).toBe(DEMO_ENTRY_COUNT);
    expect(seeded.unfinished).toEqual(['2026-03-15']);
    expect(vault.getStats().entryCount).toBe(DEMO_ENTRY_COUNT);
    expect(vault.getStats().wordCount).toBeGreaterThan(0);

    // Today is deliberately empty of a saved reading so the live demo can run
    // "Finish page" and the vault threads agent.
    const today = vault.getEntry('2026-03-15');
    expect(today.title).toBe('The pace of the cedar bench');
    expect(today.wordCount).toBeGreaterThan(0);
    expect(today.mood).toBeNull();
    expect(today.primaryEmotion).toBeNull();
    expect(today.summary).toBeNull();
    expect(today.tags).toEqual([]);
    expect(today.palette).toBeNull();
    expect(today.metadataSource).toBeNull();
    expect(today.paletteSource).toBeNull();
    expect(today.reflection).toBeNull();

    const oldest = vault.getEntry('2026-02-13');
    expect(oldest.title).toBe('Saying yes before checking in');
    expect(oldest.mood).toBe(4);
    expect(oldest.primaryEmotion).toBe('strained');
    expect(oldest.tags).toEqual(expect.arrayContaining(['boundaries', 'somatic', 'rest']));
    expect(oldest.palette.hex_colors).toHaveLength(3);
    expect(oldest.palette.vibe_name).toBe('overcast slate');
    expect(oldest.reflection).toBe(
      'Where in your body did you first notice the yes felt too heavy?'
    );
    expect(oldest.reflections).toHaveLength(1);
    expect(oldest.reflections[0].answer).toMatch(/shoulder blades/i);

    const twentyDaysAgo = vault.getEntry('2026-02-23');
    expect(twentyDaysAgo.title).toBe('Moss on the creek bench');
    expect(twentyDaysAgo.palette.vibe_name).toBe('morning lichen');

    const recentAnswer = vault.getEntry('2026-03-06');
    expect(recentAnswer.title).toBe('A small, honest no');
    expect(recentAnswer.reflections).toHaveLength(1);
    expect(vault.getPreviousReflection('2026-03-15')).toMatchObject({
      date: '2026-03-06',
      reflection: 'What made it possible to pause before answering this time?'
    });

    const yesterday = vault.getEntry('2026-03-14');
    expect(yesterday.title).toBe('Sketching without a plan');
    expect(yesterday.palette.vibe_name).toBe('linen ink');

    // Nothing but today's page is missing its reading.
    const unfinishedEntries = seeded.dates
      .map((date) => vault.getEntry(date))
      .filter((entry) => entry.mood === null && !entry.palette && entry.summary === null);
    expect(unfinishedEntries.map((entry) => entry.date)).toEqual(['2026-03-15']);

    vault.close();
  });

  it('can finish today and add real threads for the screenshot fixture', () => {
    const vault = makeVault();
    const seeded = seedMockJournal(vault, {
      now,
      finishToday: true,
      withThreads: true
    });

    expect(seeded.unfinished).toEqual([]);
    const today = vault.getEntry('2026-03-15');
    expect(today.mood).toBe(8);
    expect(today.primaryEmotion).toBe('steady');
    expect(today.palette.vibe_name).toBe('cedar shade');
    expect(today.threads.question).toBe(
      'What changes when you let the work rest before you push it?'
    );
    expect(today.threads.links.map((link) => link.date)).toEqual([
      '2026-03-03',
      '2026-03-06'
    ]);
    for (const link of today.threads.links) {
      const target = vault.getEntry(link.date);
      expect(target.body).toContain(link.anchor);
    }

    vault.close();
  });
});
