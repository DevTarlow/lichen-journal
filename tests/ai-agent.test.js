import { describe, expect, it } from 'vitest';
import { pickAnchors, runThreadsAgent } from '../src/main/ai-agent.js';

const ENTRY = {
  '2026-10-02': {
    title: 'Slow river',
    body: 'I walked to the river. The water was low. I stayed until the light went.'
  },
  '2026-10-11': {
    title: 'Kitchen',
    body: 'I made soup for myself. The kitchen felt warm.'
  }
};

function fakeComplete(responses) {
  const calls = [];
  const queue = [...responses];
  return {
    calls,
    async complete(options) {
      calls.push(options);
      const next = queue.shift();
      if (next instanceof Error) throw next;
      return typeof next === 'function' ? next(options) : next;
    }
  };
}

function fakeTools() {
  const calls = [];
  return {
    calls,
    tools: [
      {
        name: 'search_entries_fts',
        description: 'Search past entries',
        parameters: { type: 'object', properties: { query: { type: 'string' } } },
        run(args) {
          calls.push({ name: 'search_entries_fts', args });
          return {
            tool: 'search_entries_fts',
            query: args.query,
            matches: [{ date: '2026-10-02', title: 'Slow river', snippet: 'river', mood: 6 }]
          };
        }
      },
      {
        name: 'get_entry_sentences',
        description: 'Read one past entry sentence by sentence',
        parameters: { type: 'object', properties: { date: { type: 'string' } } },
        run(args) {
          calls.push({ name: 'get_entry_sentences', args });
          return {
            tool: 'get_entry_sentences',
            date: args.date,
            sentences: [{ index: 1, text: 'I walked to the river.' }]
          };
        }
      }
    ]
  };
}

const PLAN = JSON.stringify({
  calls: [
    { tool: 'search_entries_fts', args: { query: 'river', excludeDate: '2026-11-03' } },
    { tool: 'get_entry_sentences', args: { date: '2026-10-02' } }
  ]
});

const SYNTH = JSON.stringify({
  links: [
    { date: '2026-10-02', sentence_index: 1, note: 'the river as a place to slow down' }
  ],
  question: 'What does the river give you that the week does not?'
});

function runner(responses) {
  const completion = fakeComplete(responses);
  return {
    completion,
    async run(overrides = {}) {
      return runThreadsAgent({
        complete: completion.complete,
        tools: fakeTools().tools,
        getEntry: (date) => ENTRY[date] || null,
        date: '2026-11-03',
        text: 'The river was quiet today.',
        ...overrides
      });
    }
  };
}

describe('threads agent', () => {
  it('plans, checks the vault, and returns only a verified past page', async () => {
    const { completion, run } = runner([PLAN, SYNTH]);
    const result = await run();

    expect(completion.calls).toHaveLength(2);
    expect(completion.calls[0].systemPrompt).toContain('search_entries_fts');
    expect(completion.calls[1].prompt).toContain('2026-10-02');
    expect(result.links).toEqual([
      {
        date: '2026-10-02',
        sentenceIndex: 1,
        anchor: 'I walked to the river.',
        title: 'Slow river',
        note: 'the river as a place to slow down'
      }
    ]);
    expect(result.question).toBe('What does the river give you that the week does not?');
    expect(result.trace.tools.map((entry) => entry.name)).toEqual([
      'search_entries_fts',
      'get_entry_sentences'
    ]);
    expect(result.trace.entriesChecked).toBe(2);
    expect(result.trace.linksVerified).toBe(1);
    expect(result.trace.steps.map((step) => step.id)).toEqual(['plan', 'tools', 'verify']);
  });

  it('drops a hallucinated date instead of surfacing a memory', async () => {
    const invented = JSON.stringify({
      links: [{ date: '2024-01-01', sentence_index: 2, note: 'something that never happened' }],
      question: 'Did this echo an older page?'
    });
    const { run } = runner([PLAN, invented, invented]);
    const result = await run();

    // The invented date is gone; the pages the checks really returned are
    // matched to their own stored lines instead.
    expect(result.links.some((link) => link.date === '2024-01-01')).toBe(false);
    expect(result.links.every((link) => link.date === '2026-10-02')).toBe(true);
    expect(result.dropped.some((item) => item.reason === 'missing')).toBe(true);
    expect(result.trace.steps.map((step) => step.id)).toContain('anchor');
  });

  it('rejects a sentence number outside the stored entry', async () => {
    const invented = JSON.stringify({
      links: [{ date: '2026-10-02', sentence_index: 9, note: 'too far' }],
      question: ''
    });
    const { run } = runner([PLAN, invented, invented]);
    const result = await run();

    expect(result.dropped.some((item) => item.reason === 'sentence')).toBe(true);
    expect(result.links).toHaveLength(1);
    expect(result.links[0].sentenceIndex).toBeGreaterThanOrEqual(1);
  });

  it('retries once with the real check results and can still succeed', async () => {
    const { completion, run } = runner([
      PLAN,
      JSON.stringify({ links: [], question: '' }),
      SYNTH
    ]);
    const result = await run();

    expect(completion.calls).toHaveLength(3);
    expect(completion.calls[2].prompt).toContain('earlier attempt');
    expect(result.links).toHaveLength(1);
    expect(result.trace.retries).toBe(1);
  });

  it('never invents a memory when the vault has nothing to cite', async () => {
    const emptyPlan = JSON.stringify({ calls: [] });
    const { run } = runner([emptyPlan, JSON.stringify({ links: [], question: '' })]);
    const result = await run();

    expect(result.links).toEqual([]);
    expect(result.question).toBe('');
    expect(result.trace.linksVerified).toBe(0);
  });

  it('removes quotation marks the vault cannot back up', async () => {
    const withQuote = JSON.stringify({
      links: [
        { date: '2026-10-02', sentence_index: 1, note: 'the river' }
      ],
      question: 'You wrote "I walked to the river." — what did that walk hold?'
    });
    const quotedButFake = JSON.stringify({
      links: [{ date: '2026-10-02', sentence_index: 1, note: 'the river' }],
      question: 'You wrote "the ocean forgave me" — what did that mean?'
    });
    const { run } = runner([PLAN, withQuote]);
    const first = await run();
    expect(first.question).toContain('"I walked to the river."');

    const second = await runner([PLAN, quotedButFake]).run();
    expect(second.question).toBe('You wrote the ocean forgave me — what did that mean?');
  });

  it('survives a plan it cannot parse by running no tools', async () => {
    const { completion, run } = runner(['I would rather not.', SYNTH]);
    const result = await run();

    expect(completion.calls).toHaveLength(2);
    expect(result.trace.tools).toEqual([]);
    expect(result.trace.steps[0].detail).toBe('nothing worth checking');
    expect(result.links).toHaveLength(1);
  });

  it('ignores a tool the model is not allowed to call', async () => {
    const sneaky = JSON.stringify({
      calls: [{ tool: 'delete_entry', args: { date: '2026-10-02' } }]
    });
    const { run } = runner([sneaky, SYNTH]);
    const result = await run();

    expect(result.trace.tools).toEqual([]);
    expect(result.links).toHaveLength(1);
  });

  it('falls back to concrete entry words when the planned search returns nothing', async () => {
    const missThenHitTools = [
      {
        name: 'search_entries_fts',
        description: 'Search past entries',
        parameters: { type: 'object', properties: { query: { type: 'string' } } },
        run(args) {
          if (args.query === 'relaxation') {
            return { tool: 'search_entries_fts', query: args.query, matches: [] };
          }
          return {
            tool: 'search_entries_fts',
            query: args.query,
            matches: [{ date: '2026-10-02', title: 'Slow river', snippet: 'river', mood: 6 }]
          };
        }
      },
      {
        name: 'get_entry_sentences',
        description: 'Read one past entry sentence by sentence',
        parameters: { type: 'object', properties: { date: { type: 'string' } } },
        run(args) {
          return {
            tool: 'get_entry_sentences',
            date: args.date,
            sentences: [{ index: 1, text: 'I walked to the river.' }]
          };
        }
      }
    ];
    const missPlan = JSON.stringify({
      calls: [{ tool: 'search_entries_fts', args: { query: 'relaxation', excludeDate: '2026-11-03' } }]
    });
    const { run } = runner([missPlan, SYNTH]);
    const result = await run({ tools: missThenHitTools });

    expect(result.links).toHaveLength(1);
    expect(result.links[0].date).toBe('2026-10-02');
    expect(result.trace.tools.map((item) => item.name)).toEqual([
      'search_entries_fts',
      'search_entries_fts',
      'get_entry_sentences'
    ]);
  });

  it('caps the plan at two tool calls', async () => {
    const tooMany = JSON.stringify({
      calls: [
        { tool: 'search_entries_fts', args: { query: 'a' } },
        { tool: 'search_entries_fts', args: { query: 'b' } },
        { tool: 'search_entries_fts', args: { query: 'c' } }
      ]
    });
    const { run } = runner([tooMany, SYNTH]);
    const result = await run();

    // Two planned checks, plus the one exact-lines read the agent adds so the
    // synthesis has sentence numbers to cite.
    expect(
      result.trace.tools.filter((tool) => tool.name === 'search_entries_fts')
    ).toHaveLength(2);
    expect(result.trace.tools.length).toBeLessThanOrEqual(3);
  });

  it('keeps the 3-tool ceiling when two planned calls miss and fallback search finds dates', async () => {
    const toolCalls = [];
    const missTwiceThenHitTools = [
      {
        name: 'search_entries_fts',
        description: 'Search past entries',
        parameters: { type: 'object', properties: { query: { type: 'string' } } },
        run(args) {
          toolCalls.push({ name: 'search_entries_fts', args });
          if (args.query === 'solitude' || args.query === 'quietness') {
            return { tool: 'search_entries_fts', query: args.query, matches: [] };
          }
          return {
            tool: 'search_entries_fts',
            query: args.query,
            matches: [
              { date: '2026-10-02', title: 'Slow river', snippet: 'river', mood: 6 },
              { date: '2026-10-11', title: 'Kitchen', snippet: 'soup', mood: 5 }
            ]
          };
        }
      },
      {
        name: 'get_entry_sentences',
        description: 'Read one past entry sentence by sentence',
        parameters: { type: 'object', properties: { date: { type: 'string' } } },
        run(args) {
          toolCalls.push({ name: 'get_entry_sentences', args });
          return {
            tool: 'get_entry_sentences',
            date: args.date,
            sentences: [{ index: 1, text: 'I walked to the river.' }]
          };
        }
      }
    ];
    const twoMissPlan = JSON.stringify({
      calls: [
        { tool: 'search_entries_fts', args: { query: 'solitude', excludeDate: '2026-11-03' } },
        { tool: 'search_entries_fts', args: { query: 'quietness', excludeDate: '2026-11-03' } }
      ]
    });
    const emptySynth = JSON.stringify({ links: [], question: '' });
    const { completion, run } = runner([twoMissPlan, emptySynth, emptySynth]);
    const result = await run({ tools: missTwiceThenHitTools });

    expect(result.trace.tools).toHaveLength(3);
    expect(result.trace.tools.map((entry) => entry.name)).toEqual([
      'search_entries_fts',
      'search_entries_fts',
      'search_entries_fts'
    ]);
    expect(toolCalls.some((call) => call.name === 'get_entry_sentences')).toBe(false);

    const synthPrompt = completion.calls[1].prompt;
    expect(synthPrompt).toMatch(/<checks>\s*Other matching entries \(search_entries_fts\):[\s\S]*2026-10-02[\s\S]*<\/checks>/);
    expect(result.links).toHaveLength(1);
    expect(result.links[0].date).toBe('2026-10-02');
    expect(result.trace.steps.map((step) => step.id)).toContain('anchor');
  });

  it('excludes today even when the planner omits excludeDate or requests today sentences', async () => {
    const seenArgs = [];
    const scopedTools = [
      {
        name: 'search_entries_fts',
        description: 'Search past entries',
        parameters: { type: 'object', properties: { query: { type: 'string' }, excludeDate: { type: 'string' } } },
        run(args) {
          seenArgs.push({ tool: 'search_entries_fts', ...args });
          const all = [
            { date: '2026-11-03', title: 'Today', snippet: 'river', mood: 6 },
            { date: '2026-10-02', title: 'Slow river', snippet: 'river', mood: 6 }
          ];
          return {
            tool: 'search_entries_fts',
            query: args.query,
            matches: all.filter((m) => m.date !== args.excludeDate)
          };
        }
      },
      {
        name: 'get_entry_sentences',
        description: 'Read one past entry sentence by sentence',
        parameters: { type: 'object', properties: { date: { type: 'string' } } },
        run(args) {
          seenArgs.push({ tool: 'get_entry_sentences', ...args });
          return {
            tool: 'get_entry_sentences',
            date: args.date,
            sentences: [{ index: 1, text: ENTRY[args.date]?.body || 'The river felt steady.' }]
          };
        }
      }
    ];
    const sloppyPlan = JSON.stringify({
      calls: [
        { tool: 'search_entries_fts', args: { query: 'river' } },
        { tool: 'get_entry_sentences', args: { date: '2026-11-03' } }
      ]
    });
    const { run } = runner([sloppyPlan, SYNTH]);
    const result = await run({ tools: scopedTools });

    expect(seenArgs[0]).toEqual({ tool: 'search_entries_fts', query: 'river', excludeDate: '2026-11-03' });
    expect(seenArgs.some((c) => c.tool === 'get_entry_sentences' && c.date === '2026-11-03')).toBe(false);
    expect(result.links).toHaveLength(1);
    expect(result.links[0].date).toBe('2026-10-02');
  });
});

describe('deterministic anchor picking', () => {
  const getEntry = (date) => ENTRY[date] || null;

  it('picks the most overlapping stored sentence from the checked pages', () => {
    const links = pickAnchors(
      [
        {
          tool: 'search_entries_fts',
          matches: [{ date: '2026-10-02', snippet: 'river' }]
        }
      ],
      { text: 'The river was quiet again today.', getEntry }
    );
    expect(links).toEqual([
      {
        date: '2026-10-02',
        sentenceIndex: 1,
        note: 'shared thread: river'
      }
    ]);
  });

  it('returns nothing when the checked pages share no real word', () => {
    const links = pickAnchors(
      [{ tool: 'search_entries_fts', matches: [{ date: '2026-10-11' }] }],
      { text: 'The river was quiet again today.', getEntry }
    );
    expect(links).toEqual([]);
  });

  it('keeps one line per page and never repeats a date', () => {
    const links = pickAnchors(
      [
        {
          tool: 'get_entry_sentences',
          date: '2026-10-02',
          sentences: [
            { index: 1, text: 'I walked to the river.' },
            { index: 2, text: 'The river was low and quiet.' }
          ]
        },
        {
          tool: 'get_entry_sentences',
          date: '2026-10-11',
          sentences: [{ index: 2, text: 'The kitchen felt warm.' }]
        }
      ],
      { text: 'The river was warm and quiet today.', getEntry }
    );
    expect(links).toHaveLength(2);
    expect(new Set(links.map((link) => link.date)).size).toBe(2);
    expect(links[0].date).toBe('2026-10-02');
    expect(links[0].sentenceIndex).toBe(2);
  });
});
