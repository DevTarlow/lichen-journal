'use strict';

const { sanitizeTags, isHexColor, normalizePalette } = require('./db');
const { numberSentences } = require('./ai-prompts');

const MAX_AI_INPUT_CHARS = 6000;
const FALLBACK_QUESTION = 'What part of this feels most important to stay with for a moment?';

function stripModelTags(value) {
  return String(value || '')
    .replace(/<\|[^|>\n]{1,64}\|>/g, ' ')
    .replace(/<\/?[A-Za-z][\w:.-]*(?:\s[^<>\n]*)?\/?>/g, ' ')
    .replace(/\[\/?(?:query|question|answer|entry|reflection|inst|sys)\]/gi, ' ')
    .replace(/<<\/?SYS>>/gi, ' ');
}

const CURATED_PALETTES = Object.freeze([
  { hex_colors: ['#4b5563', '#7c8794', '#d8d3c8'], vibe_name: 'still slate' },
  { hex_colors: ['#5b6670', '#8c949b', '#d9d5cc'], vibe_name: 'quiet fog' },
  { hex_colors: ['#7a6f63', '#a89a8a', '#e4d8c6'], vibe_name: 'warm clay' },
  { hex_colors: ['#6f7d68', '#a3ad95', '#e3ddce'], vibe_name: 'soft lichen' },
  { hex_colors: ['#4f6b52', '#9db28f', '#e7e2d3'], vibe_name: 'quiet moss' },
  { hex_colors: ['#4d7a6a', '#8ab5a2', '#eadfc9'], vibe_name: 'green spring' },
  { hex_colors: ['#7b8f5a', '#b8c48a', '#f0e6c8'], vibe_name: 'sunlit sage' },
  { hex_colors: ['#a5814f', '#d0b07d', '#f3e6c4'], vibe_name: 'golden hour' },
  { hex_colors: ['#a56a4f', '#d99a76', '#f3d8bd'], vibe_name: 'amber ember' },
  { hex_colors: ['#8a5a6b', '#bd8f9c', '#edd9d2'], vibe_name: 'rose dusk' }
]);

function truncateForModel(text, maxChars = MAX_AI_INPUT_CHARS) {
  const value = typeof text === 'string' ? text.trim() : '';
  if (value.length <= maxChars) return value;
  const cut = value.slice(0, maxChars);
  const lastSpace = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('\n'));
  return `${lastSpace > maxChars * 0.7 ? cut.slice(0, lastSpace) : cut}. [entry continues]`;
}

function parseJsonObject(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') return null;
  let text = raw.trim();
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const FIELD_TAG_NAMES = new Set([
  'summary',
  'tags',
  'mood',
  'emotion',
  'primary-emotion',
  'primary_emotion',
  'anchors',
  'hex-colors',
  'hex_colors',
  'vibe-name',
  'vibe_name',
  'json'
]);

function trimFieldValue(value) {
  return String(value == null ? '' : value)
    .trim()
    .replace(/^[\s"'[\],;]+/, '')
    .replace(/[\s"'\],;]+$/, '');
}

function fieldString(raw, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [
    new RegExp(`"${escaped}"\\s*:\\s*"([^"]*)"`, 'i'),
    new RegExp(`"${escaped}"\\s*:\\s*'([^']*)'`, 'i'),
    new RegExp(`"${escaped}"\\s*:\\s*([^,}\\n]+)`, 'i'),
    new RegExp(`\\b${escaped}\\b\\s*[:=]\\s*"([^"]*)"`, 'i'),
    new RegExp(`\\b${escaped}\\b\\s*[:=]\\s*([^,}\\n]+)`, 'i')
  ];
  for (const pattern of patterns) {
    const match = raw.match(pattern);
    if (match && match[1]) return trimFieldValue(match[1]);
  }
  return '';
}

function looseTags(raw) {
  const arrayMatch = raw.match(/["']?tags["']?\s*[:=]\s*\[([^\]]*)\]/i);
  const stringMatch =
    raw.match(/["']?tags["']?\s*[:=]\s*"([^"]*)"/i) ||
    raw.match(/\btags\b\s*[:=]\s*([^\n}]+)/i);
  let source = arrayMatch ? arrayMatch[1] : stringMatch ? stringMatch[1] : '';
  if (!source) return [];
  if (!arrayMatch) {
    source = source.split(/["']?(?:anchors|mood|summary|primary_emotion)["']?\s*[:=]/i)[0];
  }
  return source
    .split(/[,;|]/)
    .map(trimFieldValue)
    .filter((tag) => {
      if (!tag) return false;
      if (/^\d+$/.test(tag)) return false;
      const normalized = tag.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      if (!normalized || /^\d+$/.test(normalized) || /^anchors?(?:-\d+)?$/.test(normalized)) {
        return false;
      }
      return !FIELD_TAG_NAMES.has(normalized);
    });
}

function looseAnchors(raw) {
  const marker = raw.search(/\banchors\b/i);
  if (marker === -1) return [];
  let segment = raw.slice(marker);
  segment = segment.split(/[}\n]/)[0];
  segment = segment.split(/"mood"|"primary_emotion"|"primary emotion"/i)[0];
  const numbers = segment.match(/\d{1,3}/g) || [];
  return numbers.map((value) => Number.parseInt(value, 10)).filter(Number.isInteger);
}

function normalizeQuoteCharacters(value) {
  return String(value || '')
    .replace(/[“”„‟]/g, '"')
    .replace(/[‘’]/g, "'");
}

function extractLooseFields(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return {};
  const text = normalizeQuoteCharacters(raw);
  return {
    summary: fieldString(text, 'summary'),
    tags: looseTags(text),
    mood: fieldString(text, 'mood'),
    primary_emotion:
      fieldString(text, 'primary_emotion') || fieldString(text, 'emotion'),
    anchors: looseAnchors(text),
    vibe_name: fieldString(text, 'vibe_name')
  };
}

function normalizeTagInput(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    return value
      .split(/[,;|]/)
      .map(trimFieldValue)
      .filter(Boolean);
  }
  return [];
}

function extractHexColors(raw, parsed) {
  const colors = [];
  const seen = new Set();
  const add = (value) => {
    if (typeof value !== 'string') return;
    const color = value.trim().toLowerCase();
    if (!isHexColor(color) || seen.has(color)) return;
    seen.add(color);
    colors.push(color);
  };
  if (parsed && Array.isArray(parsed.hex_colors)) {
    for (const value of parsed.hex_colors) add(value);
  }
  if (typeof raw === 'string') {
    for (const value of raw.match(/#[0-9a-f]{6}/gi) || []) add(value);
  }
  return colors.slice(0, 3);
}

function cleanReflection(raw) {
  let text = typeof raw === 'string' ? raw : '';
  text = stripModelTags(
    text
      .replace(/\[(?:Start|End)\s+thinking\]/gi, ' ')
      .replace(/<\/?think>/gi, ' ')
      .replace(/^\s*thinking\s*[:\-–]?\s*/i, ' ')
      .replace(/```[\w-]*\n?/g, '')
      .replace(/```/g, '')
      .replace(/\r/g, '')
  )
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  if (!text) return FALLBACK_QUESTION;

  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  text = lines.find((line) => line.includes('?')) || lines[0] || text;

  text = text
    .replace(/^(?:companion|assistant|question|query|answer|reflection|user|system)\s*:\s*/i, '')
    .replace(/^["'“”‘’]+/, '')
    .replace(/["'“”‘’]+$/, '')
    .trim();

  const questionIndex = text.indexOf('?');
  if (questionIndex !== -1) {
    text = text.slice(0, questionIndex + 1);
  } else {
    const sentence = text.match(/^[^.!?]+[.!]?/);
    text = sentence ? sentence[0].trim() : text;
    text = text.replace(/[.!]+$/, '').trim();
    if (text) text = `${text}?`;
  }

  if (!text || text === '?') return FALLBACK_QUESTION;
  return Array.from(text).slice(0, 320).join('');
}

function fallbackSummary(text) {
  const cleaned = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'A private journal entry.';
  const sentence = cleaned.match(/^.{0,200}?[.!?](?:\s|$)/);
  const summary = (sentence ? sentence[0] : cleaned).trim();
  return Array.from(summary).slice(0, 200).join('');
}

function clampMood(value) {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.max(1, Math.min(10, Math.round(numeric)));
}

function cleanEmotion(value) {
  if (typeof value !== 'string') return 'reflective';
  const emotion = value
    .toLowerCase()
    .replace(/[^\p{L}\s-]+/gu, '')
    .trim()
    .split(/\s+/)[0];
  return Array.from(emotion || 'reflective').slice(0, 40).join('');
}

function pickAnchors(value, sentences) {
  if (!Array.isArray(value) || !Array.isArray(sentences) || sentences.length === 0) return [];
  const anchors = [];
  const seen = new Set();
  for (const candidate of value) {
    const match = String(candidate).match(/\d+/);
    const index = match ? Number.parseInt(match[0], 10) : NaN;
    if (!Number.isInteger(index) || index < 1 || index > sentences.length) continue;
    if (seen.has(index)) continue;
    const sentence = String(sentences[index - 1] || '').trim();
    if (!sentence) continue;
    seen.add(index);
    anchors.push(Array.from(sentence).slice(0, 240).join(''));
    if (anchors.length >= 3) break;
  }
  return anchors;
}

function normalizeMetadata(raw, text, sentences = []) {
  const parsed = parseJsonObject(raw) || {};
  const loose = extractLooseFields(raw);
  const summaryValue =
    (typeof parsed.summary === 'string' && parsed.summary.trim()) || loose.summary;
  const summaryFromModel = Boolean(summaryValue && String(summaryValue).trim());
  const summary = summaryFromModel
    ? Array.from(String(summaryValue).replace(/\s+/g, ' ').trim())
        .slice(0, 240)
        .join('')
    : fallbackSummary(text);
  const tags = sanitizeTags(
    normalizeTagInput(
      Array.isArray(parsed.tags) || typeof parsed.tags === 'string'
        ? parsed.tags
        : loose.tags
    ),
    6
  ).filter(
    (tag) =>
      !FIELD_TAG_NAMES.has(tag) &&
      !/^\d+$/.test(tag) &&
      !/^anchors?(?:-\d+)?$/.test(tag)
  );
  const mood = clampMood(parsed.mood ?? loose.mood);
  const emotionValue =
    (typeof parsed.primary_emotion === 'string' && parsed.primary_emotion.trim()) ||
    loose.primary_emotion;
  const primaryEmotion = cleanEmotion(emotionValue);
  const anchorsValue = Array.isArray(parsed.anchors) ? parsed.anchors : loose.anchors;
  const fromModel =
    summaryFromModel &&
    mood !== null &&
    tags.length > 0 &&
    typeof emotionValue === 'string' &&
    Boolean(emotionValue.trim());
  return {
    summary,
    tags,
    mood,
    primary_emotion: primaryEmotion,
    anchors: fromModel ? pickAnchors(anchorsValue, sentences) : [],
    source: fromModel ? 'model' : 'fallback'
  };
}

function hashText(text) {
  let hash = 0;
  const value = String(text || '');
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

function fallbackPalette(mood, text) {
  const numericMood = clampMood(mood);
  const index = numericMood
    ? numericMood - 1
    : hashText(text) % CURATED_PALETTES.length;
  const palette = CURATED_PALETTES[index] || CURATED_PALETTES[4];
  return {
    hex_colors: [...palette.hex_colors],
    vibe_name: palette.vibe_name
  };
}

function normalizePaletteResult(raw, { text = '', mood = null } = {}) {
  const parsed = parseJsonObject(raw) || {};
  const colors = extractHexColors(raw, parsed);
  if (colors.length !== 3) {
    return { ...fallbackPalette(mood, text), fallback: true };
  }
  const loose = extractLooseFields(raw);
  const rawVibe =
    (typeof parsed.vibe_name === 'string' && parsed.vibe_name.trim()) ||
    loose.vibe_name ||
    '';
  const vibe =
    rawVibe && !/[{}\[\]":]/.test(rawVibe)
      ? Array.from(rawVibe.toLowerCase()).slice(0, 48).join('')
      : fallbackPalette(mood, text).vibe_name;
  try {
    return {
      ...normalizePalette({
        hex_colors: colors,
        vibe_name: vibe
      }),
      fallback: false
    };
  } catch {
    return { ...fallbackPalette(mood, text), fallback: true };
  }
}


// ---------------------------------------------------------------------------
// Vault threads: tolerant tool planning, then a deterministic grounding gate.
// Nothing the model says about the past reaches the interface until it has been
// checked against SQLite and replaced with the stored sentence.
// ---------------------------------------------------------------------------

const MAX_THREAD_LINKS = 2;
const TOOL_CALL_KEYS = new Set([
  'tool',
  'name',
  'tool_name',
  'function',
  'args',
  'arguments',
  'params',
  'input'
]);
const MAX_TOOL_CALLS = 2;
const MAX_THREAD_NOTE_CHARS = 160;

function normalizeToolCalls(list, { maxCalls = MAX_TOOL_CALLS, allowedNames = null } = {}) {
  const calls = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item !== 'object') continue;
    let name = item.tool ?? item.name ?? item.tool_name ?? '';
    let argsRaw = item.args ?? item.arguments ?? item.params ?? item.input ?? null;
    if (!name && item.function && typeof item.function === 'object') {
      name = item.function.name ?? '';
      argsRaw = item.function.arguments ?? null;
    }
    name = typeof name === 'string' ? name.trim() : '';
    if (!name) continue;
    if (allowedNames && !allowedNames.includes(name)) continue;
    let args = {};
    if (typeof argsRaw === 'string') {
      try {
        const parsedArgs = JSON.parse(argsRaw);
        args = parsedArgs && typeof parsedArgs === 'object' && !Array.isArray(parsedArgs) ? parsedArgs : {};
      } catch {
        args = {};
      }
    } else if (argsRaw && typeof argsRaw === 'object' && !Array.isArray(argsRaw)) {
      args = argsRaw;
    }
    // Small models often flatten the arguments next to the tool name, for
    // example {"tool":"search_entries_fts","query":"moss"}. Treat the remaining
    // keys as the arguments rather than running the tool with nothing.
    if (!Object.keys(args).length) {
      for (const [key, value] of Object.entries(item)) {
        if (TOOL_CALL_KEYS.has(key)) continue;
        args[key] = value;
      }
    }
    calls.push({ name, args });
    if (calls.length >= Math.max(0, maxCalls)) break;
  }
  return calls;
}

/**
 * Read a planned set of vault tool calls. It accepts the shapes a small model
 * actually produces: a wrapper object, a bare array, fenced JSON, and either
 * `tool`/`name` keys. Unknown tools are dropped here; the caller re-checks.
 */
function parseToolPlan(raw, { maxCalls = MAX_TOOL_CALLS, allowedNames = null } = {}) {
  const text = typeof raw === 'string' ? raw : '';
  const parsed = parseJsonObject(text);
  let list = [];
  if (parsed) {
    for (const key of ['calls', 'tools', 'plan', 'steps', 'tool_calls']) {
      if (Array.isArray(parsed[key])) {
        list = parsed[key];
        break;
      }
    }
    if (!list.length && (parsed.call || parsed.tool || parsed.name)) {
      list = [parsed.call || parsed];
    }
  }
  if (!list.length) {
    const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
    const start = trimmed.indexOf('[');
    const end = trimmed.lastIndexOf(']');
    if (start !== -1 && end > start) {
      try {
        const array = JSON.parse(trimmed.slice(start, end + 1));
        if (Array.isArray(array)) list = array;
      } catch {
        list = [];
      }
    }
  }
  const calls = normalizeToolCalls(list, { maxCalls, allowedNames });
  if (!calls.length && allowedNames && allowedNames.length) {
    // A small model can emit JSON that does not parse at all, for example
    // {"calls":[["search_entries_fts","query":"moss"]]}. Recover the tool name
    // and its known arguments from the text rather than dropping the step.
    const loose = extractLooseToolCall(text, allowedNames);
    if (loose) calls.push(loose);
  }
  return { calls };
}

const LOOSE_ARG_KEYS = Object.freeze([
  'query',
  'tag',
  'date',
  'beforeDate',
  'excludeDate',
  'days',
  'limit'
]);

function extractLooseToolCall(raw, allowedNames) {
  const text = String(raw || '');
  const name = allowedNames.find((candidate) => text.includes(candidate));
  if (!name) return null;
  const args = {};
  for (const key of LOOSE_ARG_KEYS) {
    const stringMatch = text.match(new RegExp(`["']${key}["']\\s*[:=]\\s*["']([^"']{1,120})["']`, 'i'));
    if (stringMatch) {
      args[key] = stringMatch[1].trim();
      continue;
    }
    const numberMatch = text.match(new RegExp(`["']${key}["']\\s*[:=]\\s*(\\d{1,3})`, 'i'));
    if (numberMatch) {
      args[key] = key === 'limit' || key === 'days' ? Number(numberMatch[1]) : numberMatch[1];
    }
  }
  return Object.keys(args).length ? { name, args } : null;
}

function normalizeThreadNote(value) {
  return Array.from(String(value == null ? '' : value).replace(/\s+/g, ' ').trim())
    .slice(0, MAX_THREAD_NOTE_CHARS)
    .join('');
}

/**
 * Deterministic grounding gate. A proposed link survives only when its date
 * exists in the vault, is not today's page, and its sentence number exists. The
 * stored sentence replaces whatever the model wrote, so a quote can never be
 * invented.
 */
function verifyThreads(proposal, { getEntry, excludeDate = '', maxLinks = MAX_THREAD_LINKS } = {}) {
  const links = [];
  const dropped = [];
  if (!proposal || typeof proposal !== 'object') return { links, dropped };
  const rawLinks = Array.isArray(proposal.links) ? proposal.links : [];
  for (const raw of rawLinks) {
    if (!raw || typeof raw !== 'object') continue;
    const date = typeof raw.date === 'string' ? raw.date.trim().slice(0, 10) : '';
    const indexValue = raw.sentence_index ?? raw.sentenceIndex ?? raw.index;
    const index = Number.parseInt(indexValue, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date === excludeDate) {
      dropped.push({ date, reason: 'date' });
      continue;
    }
    let entry = null;
    try {
      entry = getEntry(date);
    } catch {
      entry = null;
    }
    if (!entry || typeof entry.body !== 'string') {
      dropped.push({ date, reason: 'missing' });
      continue;
    }
    const { sentences } = numberSentences(entry.body);
    if (!Number.isInteger(index) || index < 1 || index > sentences.length) {
      dropped.push({ date, reason: 'sentence' });
      continue;
    }
    const anchor = String(sentences[index - 1] || '').trim();
    if (!anchor) {
      dropped.push({ date, reason: 'sentence' });
      continue;
    }
    if (links.some((link) => link.date === date && link.anchor === anchor)) continue;
    links.push({
      date,
      sentenceIndex: index,
      anchor: Array.from(anchor).slice(0, 240).join(''),
      title: typeof entry.title === 'string' ? entry.title.slice(0, 120) : '',
      note: normalizeThreadNote(raw.note)
    });
    if (links.length >= Math.max(1, maxLinks)) break;
  }
  return { links, dropped };
}

/**
 * Remove quotation marks around any phrase that does not appear verbatim in a
 * verified sentence. The words stay, the borrowed authority does not.
 */
function scrubUnverifiedQuotes(question, sentences = []) {
  const anchors = (Array.isArray(sentences) ? sentences : [])
    .map((sentence) => String(sentence || '').toLowerCase())
    .filter(Boolean);
  if (!anchors.length) return String(question || '').replace(/[\u201c\u201d"]/g, '');
  return String(question || '').replace(/[\u201c"]([^\u201d"\n]{3,160})[\u201d"]/g, (match, inner) => {
    const needle = inner.trim().toLowerCase();
    if (anchors.some((anchor) => anchor.includes(needle))) return match;
    return inner;
  });
}

function cleanThreadQuestion(raw) {
  let text = stripModelTags(
    String(raw || '')
      .replace(/\[\/?(?:query|question|answer|entry|reflection|inst|sys)\]/gi, ' ')
      .replace(/```[\w-]*\n?/g, '')
      .replace(/```/g, '')
      .replace(/\r/g, '')
  )
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  text = text.replace(/^(?:companion|assistant|question|reflection|thread)\s*:\s*/i, '');
  text = text.replace(/^["'\u201c\u201d\u2018\u2019]+/, '').replace(/["'\u201c\u201d\u2018\u2019]+$/, '');
  const questionIndex = text.indexOf('?');
  if (questionIndex === -1) return '';
  text = collapseRepeats(text.slice(0, questionIndex + 1)).trim();
  return Array.from(text).slice(0, 320).join('');
}

/**
 * Collapse a model that starts repeating itself, without touching normal
 * repetition of a word in a sentence.
 */
function collapseRepeats(value) {
  let text = String(value == null ? '' : value);
  if (!text) return text;
  // Immediate word stutter: "calm calm calm".
  text = text.replace(/\b(\w+)(?:\s+\1\b)+/gi, '$1');
  // A phrase repeated two or more times in a row, punctuation aside.
  let previous;
  do {
    previous = text;
    text = text.replace(
      /\b((?:\w+[\s,]+){0,7}\w+)(?:[.!?,;:\s]+\1){2,}/gi,
      '$1'
    );
  } while (text !== previous);
  return text;
}

function formatAiError(error) {
  if (!error) return { code: 'AI_ERROR', message: 'The companion could not respond.' };
  return {
    code: typeof error.code === 'string' ? error.code : 'AI_ERROR',
    message: typeof error.message === 'string' ? error.message : 'The companion could not respond.'
  };
}

module.exports = {
  MAX_AI_INPUT_CHARS,
  MAX_THREAD_LINKS,
  MAX_TOOL_CALLS,
  MAX_THREAD_NOTE_CHARS,
  normalizeToolCalls,
  extractLooseToolCall,
  parseToolPlan,
  verifyThreads,
  scrubUnverifiedQuotes,
  cleanThreadQuestion,
  collapseRepeats,
  FALLBACK_QUESTION,
  CURATED_PALETTES,
  truncateForModel,
  parseJsonObject,
  cleanReflection,
  stripModelTags,
  fallbackSummary,
  clampMood,
  cleanEmotion,
  normalizeMetadata,
  normalizePaletteResult,
  fallbackPalette,
  formatAiError,
  hashText
};
