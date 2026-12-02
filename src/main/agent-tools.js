'use strict';

// Read-only vault tools for the threads agent. Every tool is a thin wrapper over
// a read path on the vault; none of them can write, and results are clipped to a
// small token budget so the whole step stays inside the 4096-token context.

const { sanitizeTag } = require('./db');
const { numberSentences } = require('./ai-prompts');

const MAX_ROWS = 5;
const MAX_RESULT_CHARS = 1200;
const MIN_ARC_DAYS = 7;
const MAX_ARC_DAYS = 60;
const DEFAULT_ARC_DAYS = 21;

class AgentToolError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'AgentToolError';
    this.code = code;
    this.details = details;
  }
}

function clampInt(value, min, max, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function requireQuery(value) {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!text) throw new AgentToolError('INVALID_QUERY', 'A search needs a word or two.');
  return Array.from(text).slice(0, 120).join('');
}

function shiftDate(date, days) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  if (!match) return '';
  const base = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  );
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

function compactEntry(summary) {
  return {
    date: summary.date,
    title: Array.from(String(summary.title || '')).slice(0, 80).join(''),
    snippet: Array.from(
      String(summary.snippet || summary.excerpt || '').replace(/\s+/g, ' ').trim()
    )
      .slice(0, 180)
      .join(''),
    mood: Number.isInteger(summary.mood) ? summary.mood : null,
    emotion: summary.primaryEmotion || null,
    tags: Array.isArray(summary.tags) ? summary.tags.slice(0, 6) : []
  };
}

function resultRows(result) {
  for (const key of ['matches', 'entries', 'sentences']) {
    if (Array.isArray(result[key])) return result[key].length;
  }
  return 0;
}

function trimResult(result, maxChars = MAX_RESULT_CHARS) {
  let text = JSON.stringify(result);
  if (text.length <= maxChars) return result;
  const copy = JSON.parse(text);
  const key = ['matches', 'entries', 'sentences'].find((name) => Array.isArray(copy[name]));
  while (key && copy[key].length && JSON.stringify(copy).length > maxChars) {
    copy[key].pop();
  }
  return copy;
}

function createVaultTools(vault) {
  if (!vault) throw new Error('Vault tools need the vault.');
  const exclude = (rows, date) => rows.filter((row) => row.date !== date).slice(0, MAX_ROWS);

  return [
    {
      name: 'search_entries_fts',
      description:
        'Search past entries by words. Returns date, title, snippet, mood, emotion, and tags.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Words to look for' },
          limit: { type: 'integer', description: `At most ${MAX_ROWS}` },
          excludeDate: { type: 'string', description: "Today's date, never returned" }
        },
        required: ['query']
      },
      run({ query, limit, excludeDate } = {}) {
        const safeQuery = requireQuery(query);
        const safeLimit = clampInt(limit, 1, MAX_ROWS, MAX_ROWS);
        const result = vault.searchEntries({ query: safeQuery, limit: MAX_ROWS });
        let entries = exclude(result.entries || [], excludeDate);
        // FTS joins words with AND, which is too strict for a theme made of
        // several felt words. When the strict search is empty, look for the
        // individual words and keep whatever the vault actually has.
        if (!entries.length) {
          const seen = new Map();
          for (const token of safeQuery.split(/\s+/).filter((word) => word.length >= 3).slice(0, 4)) {
            for (const row of vault.searchEntries({ query: token, limit: MAX_ROWS }).entries || []) {
              if (row.date === excludeDate || seen.has(row.date)) continue;
              seen.set(row.date, row);
            }
          }
          entries = [...seen.values()];
        }
        return {
          tool: 'search_entries_fts',
          query: safeQuery,
          matches: entries.slice(0, safeLimit).map(compactEntry)
        };
      }
    },
    {
      name: 'get_recent_mood_arc',
      description:
        'Read the mood, emotion, and top tags of recent days before a date. Returns one row per day.',
      parameters: {
        type: 'object',
        properties: {
          days: { type: 'integer', description: `Between ${MIN_ARC_DAYS} and ${MAX_ARC_DAYS}` },
          beforeDate: { type: 'string', description: 'The date to look back from' }
        },
        required: ['beforeDate']
      },
      run({ days, beforeDate } = {}) {
        const safeDays = clampInt(days, MIN_ARC_DAYS, MAX_ARC_DAYS, DEFAULT_ARC_DAYS);
        const to = shiftDate(beforeDate, -1);
        const from = shiftDate(beforeDate, -safeDays);
        if (!from || !to) {
          throw new AgentToolError('INVALID_DATE', 'A real date is needed to look back.');
        }
        const rows = vault.getEntriesRange(from, to);
        return {
          tool: 'get_recent_mood_arc',
          days: safeDays,
          entries: rows.map((row) => ({
            date: row.date,
            mood: Number.isInteger(row.mood) ? row.mood : null,
            emotion: row.primaryEmotion || null,
            tags: Array.isArray(row.tags) ? row.tags.slice(0, 4) : []
          }))
        };
      }
    },
    {
      name: 'get_entries_by_tag',
      description: 'Find past entries carrying one tag, newest first.',
      parameters: {
        type: 'object',
        properties: {
          tag: { type: 'string' },
          limit: { type: 'integer' },
          excludeDate: { type: 'string' }
        },
        required: ['tag']
      },
      run({ tag, limit, excludeDate } = {}) {
        const safeTag = sanitizeTag(tag);
        if (!safeTag) {
          throw new AgentToolError('INVALID_TAG', 'A tag is needed to look for past pages.');
        }
        const safeLimit = clampInt(limit, 1, MAX_ROWS, MAX_ROWS);
        const result = vault.searchEntries({ query: '', tags: [safeTag], limit: MAX_ROWS });
        return {
          tool: 'get_entries_by_tag',
          tag: safeTag,
          matches: exclude(result.entries || [], excludeDate)
            .slice(0, safeLimit)
            .map(compactEntry)
        };
      }
    },
    {
      name: 'get_entry_sentences',
      description:
        'Read the numbered sentences of one past entry so a link can quote it exactly.',
      parameters: {
        type: 'object',
        properties: { date: { type: 'string' } },
        required: ['date']
      },
      run({ date } = {}) {
        const safeDate = typeof date === 'string' ? date.trim().slice(0, 10) : '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(safeDate)) {
          throw new AgentToolError('INVALID_DATE', 'That is not a real date.');
        }
        let entry = null;
        try {
          entry = vault.getEntry(safeDate);
        } catch {
          throw new AgentToolError('INVALID_DATE', 'That is not a real date.');
        }
        if (!entry) return { tool: 'get_entry_sentences', date: safeDate, sentences: [] };
        const { sentences } = numberSentences(String(entry.body || ''));
        return {
          tool: 'get_entry_sentences',
          date: safeDate,
          title: Array.from(String(entry.title || '')).slice(0, 80).join(''),
          sentences: sentences.map((text, index) => ({
            index: index + 1,
            text: Array.from(text).slice(0, 200).join('')
          }))
        };
      }
    }
  ];
}

function callTool(tools, call) {
  const list = Array.isArray(tools) ? tools : [];
  const name = call && typeof call.name === 'string' ? call.name : '';
  const tool = list.find((candidate) => candidate.name === name);
  if (!tool) {
    throw new AgentToolError('UNKNOWN_TOOL', 'That local check is not available.');
  }
  const args = call && call.args && typeof call.args === 'object' ? call.args : {};
  let result;
  try {
    result = tool.run(args);
  } catch (error) {
    if (error instanceof AgentToolError) throw error;
    throw new AgentToolError(
      'TOOL_FAILED',
      'That local check could not run.',
      error && error.message
    );
  }
  return trimResult(result);
}

module.exports = {
  MAX_ROWS,
  MAX_RESULT_CHARS,
  MIN_ARC_DAYS,
  MAX_ARC_DAYS,
  DEFAULT_ARC_DAYS,
  AgentToolError,
  clampInt,
  shiftDate,
  compactEntry,
  resultRows,
  trimResult,
  createVaultTools,
  callTool
};
