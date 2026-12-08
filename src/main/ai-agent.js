'use strict';

// The threads agent: one plan, at most two read-only vault checks, one grounded
// synthesis, and a deterministic gate before anything is shown. Every model
// call and every tool is injected, so the whole loop is unit-testable and the
// engine keeps its request queue and cancellation.

const {
  parseToolPlan,
  parseJsonObject,
  verifyThreads,
  scrubUnverifiedQuotes,
  cleanThreadQuestion
} = require('./ai-utils');
const {
  THREADS_SYNTH_SYSTEM_PROMPT,
  THREADS_QUESTION_SYSTEM_PROMPT,
  threadsPlanSystemPrompt,
  threadsPlanPrompt,
  threadsSynthPrompt,
  threadsQuestionPrompt
} = require('./ai-prompts');
const { numberSentences } = require('./ai-prompts');
const { callTool, resultRows } = require('./agent-tools');

const MAX_MODEL_STEPS = 4;
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'was', 'were', 'are', 'have',
  'has', 'had', 'but', 'not', 'you', 'your', 'his', 'her', 'its', 'our',
  'they', 'them', 'then', 'than', 'when', 'what', 'which', 'who', 'how',
  'why', 'all', 'any', 'can', 'could', 'would', 'should', 'just', 'very',
  'felt', 'feel', 'feeling', 'little', 'some', 'more', 'much', 'out', 'into',
  'about', 'from', 'after', 'before', 'again', 'still', 'today'
]);

function contentTokens(value) {
  return (String(value == null ? '' : value).toLowerCase().match(/[\p{L}\p{N}']+/gu) || []).filter(
    (token) => token.length > 2 && !STOP_WORDS.has(token)
  );
}

function overlapScore(a, b) {
  const other = new Set(contentTokens(b));
  return contentTokens(a).filter((token) => other.has(token)).length;
}

/**
 * Deterministic grounding assist: when the model does not name a page it can
 * back up, fall back to the pages the local checks actually returned and pick
 * the line that shares the most real words with today's entry. The result goes
 * through the same gate, so it can only ever be a stored sentence.
 */
function pickAnchors(results, { text = '', getEntry, excludeDate = '', maxLinks = 2 } = {}) {
  const candidates = new Map();
  for (const result of Array.isArray(results) ? results : []) {
    if (
      result &&
      result.tool === 'get_entry_sentences' &&
      typeof result.date === 'string' &&
      result.date !== excludeDate &&
      Array.isArray(result.sentences) &&
      result.sentences.length
    ) {
      candidates.set(
        result.date,
        result.sentences.map((sentence) => ({
          index: Number(sentence.index),
          text: String(sentence.text || '')
        }))
      );
    }
  }
  for (const result of Array.isArray(results) ? results : []) {
    for (const match of (result && result.matches) || []) {
      if (!match || typeof match.date !== 'string' || match.date === excludeDate || candidates.has(match.date)) {
        continue;
      }
      let entry = null;
      try {
        entry = getEntry(match.date);
      } catch {
        entry = null;
      }
      if (!entry || typeof entry.body !== 'string') continue;
      const { sentences } = numberSentences(entry.body);
      candidates.set(
        match.date,
        sentences.map((sentenceText, index) => ({ index: index + 1, text: sentenceText }))
      );
    }
  }

  const scored = [];
  for (const [date, sentences] of candidates) {
    for (const sentence of sentences) {
      if (!Number.isInteger(sentence.index) || !sentence.text) continue;
      const score = overlapScore(text, sentence.text);
      if (score <= 0) continue;
      const shared = contentTokens(text).filter((token) =>
        contentTokens(sentence.text).includes(token)
      );
      scored.push({ date, sentenceIndex: sentence.index, score, shared });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.date.localeCompare(b.date));

  const links = [];
  const usedDates = new Set();
  for (const item of scored) {
    if (usedDates.has(item.date)) continue;
    usedDates.add(item.date);
    const shared = [...new Set(item.shared)].slice(0, 3).join(', ');
    links.push({
      date: item.date,
      sentenceIndex: item.sentenceIndex,
      note: shared ? `shared thread: ${shared}` : ''
    });
    if (links.length >= Math.max(1, maxLinks)) break;
  }
  return links;
}
const MAX_PLAN_CHARS = 2400;
const DEFAULT_TOOL_CALLS = 2;
const DEFAULT_RETRIES = 1;

function traceStep(id, label, detail) {
  return { id, label, detail };
}

/**
 * Run the bounded vault-aware loop for one page.
 *
 * @param {object} options
 * @param {function} options.complete      ({ systemPrompt, prompt, maxTokens, temperature, responsePrefix }) => string
 * @param {Array} options.tools            read-only vault tools
 * @param {function} options.getEntry      (date) => entry | null
 * @param {string} options.date            today's page date
 * @param {string} options.text            today's page text
 * @param {object} [options.metadata]      already-extracted themes
 */
async function runThreadsAgent({
  complete,
  tools = [],
  getEntry,
  date = '',
  text = '',
  metadata = null,
  maxToolCalls = DEFAULT_TOOL_CALLS,
  retries = DEFAULT_RETRIES
} = {}) {
  if (typeof complete !== 'function') {
    throw new Error('The threads agent needs a completion function.');
  }
  if (typeof getEntry !== 'function') {
    throw new Error('The threads agent needs a way to read past entries.');
  }

  const trace = {
    tools: [],
    entriesChecked: 0,
    linksVerified: 0,
    dropped: 0,
    retries: 0,
    steps: []
  };
  const allowedNames = (Array.isArray(tools) ? tools : []).map((tool) => tool.name);

  // Step 1 — understand the page and plan at most two local checks.
  const planRaw = await complete({
    systemPrompt: threadsPlanSystemPrompt(tools),
    prompt: threadsPlanPrompt(text, { date, metadata }),
    maxTokens: 220,
    temperature: 0.1,
    responsePrefix: '{"calls":['
  });
  const plan = parseToolPlan(String(planRaw || '').slice(0, MAX_PLAN_CHARS), {
    maxCalls: maxToolCalls,
    allowedNames
  });
  trace.steps.push(
    traceStep(
      'plan',
      'Planned the check',
      plan.calls.length
        ? `${plan.calls.length} local ${plan.calls.length === 1 ? 'check' : 'checks'}`
        : 'nothing worth checking'
    )
  );

  // Step 2 — run the requested queries locally, read-only, with tight results.
  // Always exclude today's date from past-entry lookups and sentence fetches so
  // the 1B planner cannot spend its budget matching the current page to itself.
  const results = [];
  for (const call of plan.calls) {
    if (
      call.name === 'get_entry_sentences' &&
      date &&
      typeof call.args?.date === 'string' &&
      call.args.date.trim().slice(0, 10) === date
    ) {
      continue;
    }
    const callArgs =
      date && (call.name === 'search_entries_fts' || call.name === 'get_entries_by_tag')
        ? { ...(call.args || {}), excludeDate: date }
        : call.args;
    try {
      const result = callTool(tools, { name: call.name, args: callArgs });
      results.push(result);
      const rows = resultRows(result);
      trace.entriesChecked += rows;
      trace.tools.push({ name: call.name, args: callArgs, rows });
    } catch (error) {
      trace.tools.push({
        name: call.name,
        failed: true,
        code: error && error.code ? error.code : 'TOOL_FAILED'
      });
    }
  }
  // If the planner asked to check the vault but its chosen query missed
  // completely (e.g. an abstract synonym), try concrete words from today's
  // page or a matching vault tag so an obvious echo isn't dropped silently.
  const foundAnyMatch = results.some(
    (result) =>
      Array.isArray(result.matches) &&
      result.matches.some((match) => match && match.date && match.date !== date)
  );
  if (plan.calls.length > 0 && !foundAnyMatch) {
    const queryWords = [...new Set(contentTokens(text))].slice(0, 3).join(' ');
    if (queryWords && allowedNames.includes('search_entries_fts')) {
      try {
        const retryResult = callTool(tools, {
          name: 'search_entries_fts',
          args: { query: queryWords, excludeDate: date }
        });
        results.push(retryResult);
        const rows = resultRows(retryResult);
        trace.entriesChecked += rows;
        trace.tools.push({
          name: 'search_entries_fts',
          args: { query: queryWords, excludeDate: date },
          rows
        });
      } catch {
        // Best-effort fallback search.
      }
    }
  }
  // The plan usually finds candidate pages by words; a citation needs the
  // numbered sentences of those pages. Fetch them deterministically (staying
  // within a 3-tool ceiling) instead of hoping the model planned each lookup.
  const fetchedDates = new Set(
    results
      .filter((result) => result.tool === 'get_entry_sentences' && result.date && result.date !== date)
      .map((result) => result.date)
  );
  const maxSentenceFetches = Math.min(2, Math.max(0, 3 - trace.tools.length));
  const candidates = [];
  for (const result of results) {
    for (const match of Array.isArray(result.matches) ? result.matches : []) {
      if (
        match &&
        match.date &&
        match.date !== date &&
        !fetchedDates.has(match.date) &&
        !candidates.includes(match.date)
      ) {
        candidates.push(match.date);
      }
    }
  }
  const extraLimit = fetchedDates.size > 0 ? 0 : maxSentenceFetches;
  if (extraLimit > 0) {
    for (const candidateDate of candidates.slice(0, extraLimit)) {
      try {
        const extra = callTool(tools, {
          name: 'get_entry_sentences',
          args: { date: candidateDate }
        });
        results.push(extra);
        fetchedDates.add(candidateDate);
        trace.tools.push({
          name: 'get_entry_sentences',
          args: { date: candidateDate },
          rows: resultRows(extra)
        });
      } catch {
        // Without exact lines the synthesis can only return no links.
      }
    }
  }
  trace.steps.push(
    traceStep(
      'tools',
      'Checked the vault',
      trace.tools.length
        ? `${trace.tools.length} ${trace.tools.length === 1 ? 'check' : 'checks'} · ${trace.entriesChecked} past ${trace.entriesChecked === 1 ? 'entry' : 'entries'}`
        : 'no past entry needed'
    )
  );

  // Step 3 — synthesize, then let the deterministic gate decide what is real.
  const synthesize = async (isRetry) => {
    const raw = await complete({
      systemPrompt: THREADS_SYNTH_SYSTEM_PROMPT,
      prompt: threadsSynthPrompt(text, { results, retry: isRetry }),
      maxTokens: 400,
      // A low temperature keeps the JSON shape; a bare "{" prefix starts the
      // object without the model repeating a wrapper it cannot close.
      temperature: 0.1,
      responsePrefix: '{'
    });
    return parseJsonObject(raw) || {};
  };

  const droppedAll = [];
  let proposal = await synthesize(false);
  let verified = verifyThreads(proposal, { getEntry, excludeDate: date });
  droppedAll.push(...verified.dropped);
  let question = cleanThreadQuestion(proposal.question);
  let attempt = 0;
  while ((!verified.links.length || !question) && attempt < retries) {
    attempt += 1;
    trace.retries = attempt;
    proposal = await synthesize(true);
    const next = verifyThreads(proposal, { getEntry, excludeDate: date });
    droppedAll.push(...next.dropped);
    if (next.links.length) verified = next;
    const nextQuestion = cleanThreadQuestion(proposal.question);
    if (nextQuestion) question = nextQuestion;
  }

  // If the model named nothing it could back up, use the pages the checks
  // actually returned and let the gate verify their stored lines.
  if (!verified.links.length) {
    const picked = pickAnchors(results, { text, getEntry, excludeDate: date });
    if (picked.length) {
      const gated = verifyThreads({ links: picked }, { getEntry, excludeDate: date });
      droppedAll.push(...gated.dropped);
      if (gated.links.length) {
        verified = gated;
        trace.steps.push(
          traceStep(
            'anchor',
            'Matched the pages to their own lines',
            `${gated.links.length} past ${gated.links.length === 1 ? 'page' : 'pages'} · exact lines`
          )
        );
      }
    }
  }

  // The links are grounded now; if the model wrote no usable question, ask for
  // exactly one against the verified lines.
  if (!question && verified.links.length) {
    try {
      const raw = await complete({
        systemPrompt: THREADS_QUESTION_SYSTEM_PROMPT,
        prompt: threadsQuestionPrompt(text, { links: verified.links }),
        maxTokens: 140,
        temperature: 0.3,
        responsePrefix: '{'
      });
      question = cleanThreadQuestion((parseJsonObject(raw) || {}).question);
    } catch {
      question = '';
    }
  }

  const anchors = verified.links.map((link) => link.anchor);
  question = verified.links.length && question ? scrubUnverifiedQuotes(question, anchors) : '';
  trace.linksVerified = verified.links.length;
  trace.dropped = droppedAll.length;
  trace.steps.push(
    traceStep(
      'verify',
      'Checked every quote',
      verified.links.length
        ? `${verified.links.length} past ${verified.links.length === 1 ? 'page' : 'pages'} verified against the vault`
        : 'no past page could be verified'
    )
  );

  return {
    question,
    links: verified.links,
    trace,
    dropped: droppedAll
  };
}

module.exports = {
  MAX_MODEL_STEPS,
  MAX_PLAN_CHARS,
  DEFAULT_TOOL_CALLS,
  DEFAULT_RETRIES,
  contentTokens,
  overlapScore,
  pickAnchors,
  runThreadsAgent
};
