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
  threadsPlanSystemPrompt,
  threadsPlanPrompt,
  threadsSynthPrompt
} = require('./ai-prompts');
const { callTool, resultRows } = require('./agent-tools');

const MAX_MODEL_STEPS = 3;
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
  const results = [];
  for (const call of plan.calls) {
    try {
      const result = callTool(tools, call);
      results.push(result);
      const rows = resultRows(result);
      trace.entriesChecked += rows;
      trace.tools.push({ name: call.name, args: call.args, rows });
    } catch (error) {
      trace.tools.push({
        name: call.name,
        failed: true,
        code: error && error.code ? error.code : 'TOOL_FAILED'
      });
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
      maxTokens: 340,
      temperature: isRetry ? 0.3 : 0.4,
      responsePrefix: '{"links":['
    });
    return parseJsonObject(raw) || {};
  };

  let proposal = await synthesize(false);
  let verified = verifyThreads(proposal, { getEntry, excludeDate: date });
  let question = cleanThreadQuestion(proposal.question);
  let attempt = 0;
  while ((!verified.links.length || !question) && attempt < retries) {
    attempt += 1;
    trace.retries = attempt;
    proposal = await synthesize(true);
    const next = verifyThreads(proposal, { getEntry, excludeDate: date });
    if (next.links.length) verified = next;
    const nextQuestion = cleanThreadQuestion(proposal.question);
    if (nextQuestion) question = nextQuestion;
  }

  const anchors = verified.links.map((link) => link.anchor);
  question = question ? scrubUnverifiedQuotes(question, anchors) : '';
  trace.linksVerified = verified.links.length;
  trace.dropped = verified.dropped.length;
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
    dropped: verified.dropped
  };
}

module.exports = {
  MAX_MODEL_STEPS,
  MAX_PLAN_CHARS,
  DEFAULT_TOOL_CALLS,
  DEFAULT_RETRIES,
  runThreadsAgent
};
