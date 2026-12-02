import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Vault } from '../src/main/db.js';
import {
  AgentToolError,
  MAX_RESULT_CHARS,
  callTool,
  createVaultTools,
  shiftDate,
  trimResult
} from '../src/main/agent-tools.js';

let tempDir;
let vault;
let tools;

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(process.cwd(), '.test-tmp-tools-'));
  vault = new Vault({
    dbPath: path.join(tempDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'test'
  });
  vault.init();
  vault.saveEntry({
    date: '2026-11-01',
    title: 'River walk',
    body: 'The river was bright after rain. I felt quiet. The moss smelled of wet stone.'
  });
  vault.applyMetadata('2026-11-01', {
    summary: 'A bright river walk.',
    tags: ['river', 'rain', 'moss'],
    mood: 7,
    primary_emotion: 'calm'
  });
  vault.saveEntry({
    date: '2026-11-02',
    title: 'Kitchen',
    body: 'I made soup for myself. The kitchen felt warm.'
  });
  vault.applyMetadata('2026-11-02', {
    summary: 'Cooking for one.',
    tags: ['kitchen'],
    mood: 6,
    primary_emotion: 'tender'
  });
  vault.saveEntry({
    date: '2026-11-04',
    title: 'Today',
    body: 'The river again. Rain on the window.'
  });
  vault.applyMetadata('2026-11-04', {
    summary: 'Rain again.',
    tags: ['river', 'rain'],
    mood: 5,
    primary_emotion: 'restless'
  });
  tools = createVaultTools(vault);
});

afterEach(() => {
  vault.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

function tool(name) {
  return tools.find((candidate) => candidate.name === name);
}

describe('read-only vault tools', () => {
  it('searches past entries and never returns today', () => {
    const result = callTool(tools, {
      name: 'search_entries_fts',
      args: { query: 'river', excludeDate: '2026-11-04' }
    });
    expect(result.tool).toBe('search_entries_fts');
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]).toMatchObject({ date: '2026-11-01', mood: 7, emotion: 'calm' });
    expect(result.matches[0].tags).toContain('river');
    expect(result.matches[0].snippet.length).toBeGreaterThan(0);
  });

  it('reports the recent mood arc before a date', () => {
    const result = callTool(tools, {
      name: 'get_recent_mood_arc',
      args: { days: 7, beforeDate: '2026-11-04' }
    });
    expect(result.days).toBe(7);
    expect(result.entries.map((entry) => entry.date)).toEqual([
      '2026-11-01',
      '2026-11-02'
    ]);
    expect(result.entries[0]).toMatchObject({ mood: 7, emotion: 'calm' });
    expect(result.entries[0].tags).toContain('river');
  });

  it('clamps the look-back window to a sane range', () => {
    const tooLong = callTool(tools, {
      name: 'get_recent_mood_arc',
      args: { days: 400, beforeDate: '2026-11-04' }
    });
    expect(tooLong.days).toBe(60);
    const tooShort = callTool(tools, {
      name: 'get_recent_mood_arc',
      args: { days: 1, beforeDate: '2026-11-04' }
    });
    expect(tooShort.days).toBe(7);
  });

  it('finds past entries by tag and excludes today', () => {
    const result = callTool(tools, {
      name: 'get_entries_by_tag',
      args: { tag: '#River', limit: 5, excludeDate: '2026-11-04' }
    });
    expect(result.tag).toBe('river');
    expect(result.matches.map((entry) => entry.date)).toEqual(['2026-11-01']);
  });

  it('returns numbered sentences for exact grounding', () => {
    const result = callTool(tools, {
      name: 'get_entry_sentences',
      args: { date: '2026-11-01' }
    });
    expect(result.sentences[0]).toEqual({
      index: 1,
      text: 'The river was bright after rain.'
    });
    expect(result.sentences).toHaveLength(3);
    expect(result.title).toBe('River walk');
  });

  it('returns an empty list for a missing entry instead of inventing one', () => {
    const result = callTool(tools, {
      name: 'get_entry_sentences',
      args: { date: '2020-01-01' }
    });
    expect(result.sentences).toEqual([]);
  });

  it('never writes to the vault', () => {
    const before = vault.getStats();
    const bodies = ['2026-11-01', '2026-11-02', '2026-11-04'].map(
      (date) => vault.getEntry(date).body
    );
    for (const entry of tools) {
      try {
        callTool(tools, { name: entry.name, args: { query: 'river', tag: 'river' } });
      } catch {
        // Some tools need their own arguments; either way they must not write.
      }
    }
    expect(vault.getStats().entryCount).toBe(before.entryCount);
    expect(['2026-11-01', '2026-11-02', '2026-11-04'].map((date) => vault.getEntry(date).body)).toEqual(
      bodies
    );
  });

  it('rejects unknown tools and unusable arguments', () => {
    expect(() => callTool(tools, { name: 'delete_everything', args: {} })).toThrow(
      AgentToolError
    );
    expect(() =>
      callTool(tools, { name: 'search_entries_fts', args: { query: '   ' } })
    ).toThrow(AgentToolError);
    expect(() =>
      callTool(tools, { name: 'get_entries_by_tag', args: { tag: '   ' } })
    ).toThrow(AgentToolError);
    expect(() =>
      callTool(tools, { name: 'get_entry_sentences', args: { date: 'yesterday' } })
    ).toThrow(AgentToolError);
  });
});

describe('tool budget helpers', () => {
  it('shifts dates across month boundaries', () => {
    expect(shiftDate('2026-11-01', -1)).toBe('2026-10-31');
    expect(shiftDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDate('nonsense', -1)).toBe('');
  });

  it('trims a result that would overflow the prompt budget', () => {
    const rows = Array.from({ length: 40 }, (_, index) => ({
      date: `2026-10-${String(index + 1).padStart(2, '0')}`,
      title: 'x'.repeat(80)
    }));
    const trimmed = trimResult({ tool: 'get_entry_sentences', sentences: rows });
    expect(JSON.stringify(trimmed).length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
    expect(trimmed.sentences.length).toBeLessThan(rows.length);
  });

  it('exposes a stable tool set', () => {
    expect(tools.map((entry) => entry.name)).toEqual([
      'search_entries_fts',
      'get_recent_mood_arc',
      'get_entries_by_tag',
      'get_entry_sentences'
    ]);
    expect(tool('get_entry_sentences').parameters.required).toEqual(['date']);
  });
});
