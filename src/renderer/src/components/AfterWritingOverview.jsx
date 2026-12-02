import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatLongDate } from '../lib/dates.js';
import { fallbackPalette, moodLabel, paletteForEntry } from '../lib/palettes.js';
import { ritualProgress } from '../lib/ritual.js';
import AgentTrace from './AgentTrace.jsx';
import {
  AlertIcon,
  CheckIcon,
  ChevronLeftIcon,
  LeafIcon,
  LichenMark,
  PaletteIcon,
  RefreshIcon,
  SparkleIcon,
  TagIcon
} from './Icons.jsx';

const TOOL_LABELS = {
  search_entries_fts: 'Searched entries',
  get_recent_mood_arc: 'Checked recent moods',
  get_entries_by_tag: 'Checked tags',
  get_entry_sentences: 'Verified exact quotes'
};

const TRACE_STEP_LABELS = {
  'Planned the check': 'Decided what to look for',
  'Checked the vault': 'Searched earlier entries',
  'Matched the pages to their own lines': 'Matched to your own words',
  'Checked every quote': 'Verified quotes against your entries'
};

function formatStepDetail(step) {
  if (!step || !step.detail) return '';
  return String(step.detail)
    .replace(/\bagainst the vault\b/gi, 'against your entries')
    .replace(/\blocal checks?\b/gi, (m) => (m.endsWith('s') ? 'journal checks' : 'journal check'));
}

function formatLinkNote(note) {
  if (!note) return '';
  return String(note).replace(/^shared thread:\s*/i, 'Shared theme: ');
}

function ReadingStage({ status, readingPhase }) {
  const progress = Math.min(100, Math.max(0, Math.round((status?.loadProgress || 0) * 100)));
  const phaseMessage =
    status?.state === 'loading'
      ? `Waking the companion… ${progress}%`
      : readingPhase === 'palette'
        ? 'Picking colors for this page…'
        : 'Noticing mood, themes, and key lines…';

  return (
    <div className="overview-panel overview-reading" aria-live="polite">
      <LichenMark size={46} />
      <h3 className="overview-heading">Reading your page…</h3>
      <p className="overview-copy">
        Your companion is reading this page privately on this computer. Nothing leaves it.
      </p>
      <div className="overview-loading">
        <span className="tiny-spinner" />
        <span>{phaseMessage}</span>
      </div>
    </div>
  );
}

export default function AfterWritingOverview({
  open,
  intent = 'finish',
  selectedDate,
  title,
  draftBody,
  entry,
  status,
  busy,
  accentColor,
  onClose,
  onExtractMetadata,
  onMoodPalette,
  onSetMood,
  onApplyAccent,
  onFindThreads,
  onSelectDate,
  onAnswerQuestion,
  onOpenSettings,
  onOpenModelSetup
}) {
  const [stage, setStage] = useState('idle');
  const [readingPhase, setReadingPhase] = useState('metadata');
  const [metadata, setMetadata] = useState(null);
  const [paletteResult, setPaletteResult] = useState(null);
  const [moodOverride, setMoodOverride] = useState(null);
  const [readingWarning, setReadingWarning] = useState('');
  const [paletteWarning, setPaletteWarning] = useState('');
  const [moodSaving, setMoodSaving] = useState(false);
  const [foundThreads, setFoundThreads] = useState(null);
  const [threadsBusy, setThreadsBusy] = useState(false);
  const [threadsError, setThreadsError] = useState('');

  const aliveRef = useRef(true);
  const runIdRef = useRef(0);
  const processedRef = useRef({ date: null, body: null });
  const wasOpenRef = useRef(false);
  const headingRef = useRef(null);
  const stageRef = useRef(null);

  const modelUnavailable = status?.state === 'missing' || status?.state === 'error';
  const mood = moodOverride ?? (Number.isInteger(entry?.mood) ? entry.mood : metadata?.mood ?? null);
  const summary = entry?.summary || metadata?.summary || '';
  const emotion = entry?.primaryEmotion || metadata?.primary_emotion || '';
  const tags =
    Array.isArray(entry?.tags) && entry.tags.length
      ? entry.tags
      : Array.isArray(metadata?.tags)
        ? metadata.tags
        : [];
  const anchors = (
    Array.isArray(metadata?.anchors) && metadata.anchors.length
      ? metadata.anchors
      : Array.isArray(entry?.anchors)
        ? entry.anchors
        : []
  )
    .filter(Boolean)
    .slice(0, 3);
  const palette = paletteResult || paletteForEntry(entry) || fallbackPalette({ date: selectedDate });
  const storedTintFallback = !paletteResult && entry?.paletteSource === 'fallback';
  const tintNote = paletteWarning
    ? paletteWarning
    : storedTintFallback
      ? 'Default colors were used because the companion wasn’t available.'
      : '';
  const progress = ritualProgress(entry);
  const savedThreads =
    entry &&
    entry.threads &&
    Array.isArray(entry.threads.links) &&
    entry.threads.links.length > 0
      ? {
          links: entry.threads.links,
          question: entry.threads.question || '',
          trace: entry.threads.trace || null
        }
      : null;
  const threads = foundThreads || savedThreads;
  const threadTraceSteps = useMemo(() => {
    const steps = (threads && threads.trace && threads.trace.steps) || [];
    const list = steps.map((step) => ({
      label: TRACE_STEP_LABELS[step.label] || step.label,
      detail: formatStepDetail(step)
    }));
    const tools = ((threads && threads.trace && threads.trace.tools) || []).filter(
      (tool) => !tool.failed
    );
    const formattedTools = tools.map((tool) => {
      const name = TOOL_LABELS[tool.name] || tool.name;
      const args = tool.args && typeof tool.args === 'object' ? tool.args : {};
      const argHint = args.query
        ? ` “${args.query}”`
        : args.tag
          ? ` #${args.tag}`
          : args.date
            ? ` ${args.date}`
            : args.days
              ? ` ${args.days} days`
              : '';
      const count = Number.isInteger(tool.rows) ? ` (${tool.rows})` : '';
      return `${name}${argHint}${count}`;
    });
    if (formattedTools.length) {
      list.push({ label: 'Checks run', detail: formattedTools.join(', ') });
    }
    return list;
  }, [threads]);

  const settled =
    progress.allDone ||
    (Number.isInteger(mood) &&
      Boolean(summary || emotion || tags.length) &&
      Boolean(paletteResult || progress.done.palette));
  const displayTitle = title?.trim() || entry?.title?.trim() || 'This page';
  const paletteStyle = palette
    ? {
        '--overview-accent': palette.hex_colors[0],
        '--overview-accent-soft': palette.hex_colors[1],
        '--overview-accent-wash': palette.hex_colors[2]
      }
    : undefined;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const startFresh = useCallback(async () => {
    const run = ++runIdRef.current;
    processedRef.current = { date: selectedDate, body: draftBody };
    setMetadata(null);
    setPaletteResult(null);
    setMoodOverride(null);
    setReadingWarning('');
    setPaletteWarning('');
    setMoodSaving(false);
    setFoundThreads(null);
    setThreadsBusy(false);
    setThreadsError('');
    setReadingPhase('metadata');
    setStage('reading');

    if (modelUnavailable) {
      setReadingWarning(
        status?.state === 'missing'
          ? 'Smart features are not set up yet. You can still set a mood and pick page colors below.'
          : 'The companion is unavailable right now. You can still set a mood and pick page colors below.'
      );
      setStage('overview');
      return;
    }

    let data = null;
    try {
      data = await onExtractMetadata();
    } catch {
      data = null;
    }
    if (!aliveRef.current || run !== runIdRef.current) return;

    if (data) {
      setMetadata(data.metadata || null);
    } else {
      const hasStoredReading = Boolean(
        entry?.summary || entry?.primaryEmotion || (Array.isArray(entry?.tags) && entry.tags.length)
      );
      setReadingWarning(
        hasStoredReading
          ? 'The companion couldn’t refresh this summary. Showing what was already saved.'
          : 'The companion couldn’t read this page right now. You can still set a mood and page colors below.'
      );
    }

    setReadingPhase('palette');
    try {
      const paletteData = await onMoodPalette();
      if (!aliveRef.current || run !== runIdRef.current) return;
      if (paletteData && paletteData.palette) {
        setPaletteResult(paletteData.palette);
        if (paletteData.palette.fallback) {
          setPaletteWarning('Default colors were used for this page.');
        }
      } else {
        setPaletteWarning('Default colors were used for this page.');
      }
    } catch {
      if (!aliveRef.current || run !== runIdRef.current) return;
      setPaletteWarning('Default colors were used for this page.');
    }

    setStage('overview');
  }, [
    draftBody,
    entry?.primaryEmotion,
    entry?.summary,
    entry?.tags,
    modelUnavailable,
    onExtractMetadata,
    onMoodPalette,
    selectedDate,
    status?.state
  ]);

  const startReview = useCallback(() => {
    processedRef.current = { date: selectedDate, body: draftBody };
    setMetadata(null);
    setPaletteResult(null);
    setMoodOverride(null);
    setReadingWarning('');
    setPaletteWarning('');
    setMoodSaving(false);
    setFoundThreads(null);
    setThreadsBusy(false);
    setThreadsError('');
    setStage('overview');
  }, [draftBody, selectedDate]);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    if (intent === 'review') {
      startReview();
      return;
    }

    if (intent === 'reread') {
      startFresh();
      return;
    }

    const processed = processedRef.current;
    if (processed.date !== selectedDate || processed.body !== draftBody) {
      startFresh();
    }
  }, [draftBody, intent, open, selectedDate, startFresh, startReview]);

  useEffect(() => {
    if (!open) return;
    headingRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open || stage === 'idle' || stage === 'reading') return;
    stageRef.current?.focus();
  }, [open, stage]);

  const findThreads = useCallback(async () => {
    if (threadsBusy || !onFindThreads) return;
    setThreadsBusy(true);
    setThreadsError('');
    try {
      const data = await onFindThreads();
      if (!aliveRef.current) return;
      if (!data) {
        setThreadsError('Could not search your past entries right now.');
        return;
      }
      setFoundThreads({
        links: Array.isArray(data.links) ? data.links : [],
        question: data.question || '',
        trace: data.trace || null
      });
    } catch {
      if (aliveRef.current) {
        setThreadsError('Could not search your past entries right now.');
      }
    } finally {
      if (aliveRef.current) setThreadsBusy(false);
    }
  }, [onFindThreads, threadsBusy]);

  const chooseMood = useCallback(
    async (value) => {
      const previous = mood;
      setMoodOverride(value);
      setMoodSaving(true);
      const updated = await onSetMood(value);
      if (!aliveRef.current) return;
      setMoodSaving(false);
      setMoodOverride(updated ? updated.mood : previous);
    },
    [mood, onSetMood]
  );

  const readAgain = useCallback(() => {
    if (busy) return;
    startFresh();
  }, [busy, startFresh]);

  return (
    <section
      className={`overview-pane ${open ? 'is-open' : ''}`}
      hidden={!open}
      aria-hidden={!open}
      aria-labelledby="overview-title"
      style={paletteStyle}
    >
      <div className="overview-card">
        <header className="overview-head">
          <div className="overview-brand">
            <LichenMark size={30} />
            <div>
              <p className="eyebrow">Page summary</p>
              <h2 id="overview-title" ref={headingRef} tabIndex={-1} className="overview-title">
                {displayTitle}
              </h2>
              <p className="overview-date">{formatLongDate(selectedDate)}</p>
            </div>
          </div>
          <button
            type="button"
            className="button button-quiet button-small overview-back"
            onClick={onClose}
          >
            <ChevronLeftIcon size={14} />
            Back to page
          </button>
        </header>

        {stage === 'idle' || stage === 'reading' ? (
          <ReadingStage status={status} readingPhase={readingPhase} />
        ) : null}

        {stage === 'overview' ? (
          <div className="overview-panel overview-settled" ref={stageRef} tabIndex={-1} aria-live="polite">
            <div className="overview-settled-head">
              <span className="overview-settled-mark" aria-hidden="true">
                <CheckIcon size={18} />
              </span>
              <h3 className="overview-heading">
                {settled ? 'Your page is complete.' : 'Summary for today.'}
              </h3>
            </div>
            <p className="overview-settled-sub">
              {settled
                ? 'Mood, themes, and page colors—adjust anything that doesn’t feel quite right.'
                : 'Adjust your mood or colors below anytime.'}
            </p>

            {readingWarning ? (
              <div className="overview-warning">
                <AlertIcon size={16} />
                <div>
                  <p>{readingWarning}</p>
                  <div className="overview-warning-actions">
                    {status?.state === 'missing' && typeof onOpenModelSetup === 'function' ? (
                      <button type="button" className="text-button" onClick={onOpenModelSetup}>
                        Set up smart features
                      </button>
                    ) : modelUnavailable ? (
                      <button type="button" className="text-button" onClick={onOpenSettings}>
                        Settings
                      </button>
                    ) : (
                      <button type="button" className="text-button" onClick={startFresh}>
                        Try again
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : null}

            {summary ? (
              <blockquote className="overview-summary">“{summary}”</blockquote>
            ) : null}

            {anchors.length ? (
              <div className="overview-anchors" data-testid="overview-anchors">
                <span className="overview-anchors-label">Lines that stood out</span>
                <ul>
                  {anchors.map((line, index) => (
                    <li key={`${index}-${line.slice(0, 16)}`}>“{line}”</li>
                  ))}
                </ul>
              </div>
            ) : null}

            <dl className="overview-rows">
              <div
                className="overview-tile overview-tile-mood"
                style={{ '--tile-accent': palette.hex_colors[0] }}
              >
                <dt className="overview-tile-head">
                  <span className="overview-tile-icon">
                    <LeafIcon size={14} />
                  </span>
                  Mood
                </dt>
                <dd className="overview-tile-body">
                  <div className="overview-tile-mood-row">
                    <button
                      type="button"
                      className="mood-step"
                      data-testid="overview-mood-minus"
                      aria-label="Lower mood by one"
                      disabled={mood === null || mood <= 1 || moodSaving}
                      onClick={() => chooseMood(mood - 1)}
                    >
                      −
                    </button>
                    <span className="overview-tile-value">
                      {mood !== null ? (
                        <>
                          <strong>{mood}</strong>
                          <span> / 10</span>
                        </>
                      ) : (
                        '—'
                      )}
                    </span>
                    <button
                      type="button"
                      className="mood-step"
                      data-testid="overview-mood-plus"
                      aria-label="Raise mood by one"
                      disabled={mood !== null ? mood >= 10 || moodSaving : moodSaving}
                      onClick={() => chooseMood(mood !== null ? mood + 1 : 5)}
                    >
                      +
                    </button>
                  </div>
                  <div className="mood-scale overview-mood-scale" role="group" aria-label="Set journal mood from 1 to 10">
                    {Array.from({ length: 10 }, (_, index) => {
                      const value = index + 1;
                      const active = mood !== null && value <= mood;
                      return (
                        <button
                          key={value}
                          type="button"
                          className={`mood-leaf ${active ? 'is-active' : ''} ${
                            mood === value ? 'is-current' : ''
                          }`}
                          onClick={() => chooseMood(value)}
                          disabled={moodSaving}
                          aria-label={`Mood ${value} of 10, ${moodLabel(value)}`}
                          aria-pressed={mood === value}
                          title={`${value} · ${moodLabel(value)}`}
                          style={{ '--leaf-height': `${8 + index * 0.9}px` }}
                        >
                          <span />
                        </button>
                      );
                    })}
                  </div>
                  <span className="overview-tile-note">
                    {mood !== null ? moodLabel(mood) : 'Tap a leaf to set'}
                  </span>
                </dd>
              </div>

              <div
                className="overview-tile"
                style={{ '--tile-accent': palette.hex_colors[1] }}
              >
                <dt className="overview-tile-head">
                  <span className="overview-tile-icon">
                    <TagIcon size={14} />
                  </span>
                  Themes
                </dt>
                <dd className="overview-tile-body">
                  <span className="overview-tile-emotion">{emotion || 'No feeling noted'}</span>
                  {tags.length ? (
                    <span className="overview-tile-tags">
                      {tags.map((tag) => (
                        <span key={tag} className="tag-chip is-static">
                          {tag}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="overview-tile-note">No tags yet</span>
                  )}
                </dd>
              </div>

              <div
                className="overview-tile"
                style={{ '--tile-accent': palette.hex_colors[2] }}
              >
                <dt className="overview-tile-head">
                  <span className="overview-tile-icon">
                    <PaletteIcon size={14} />
                  </span>
                  Page colors
                </dt>
                <dd className="overview-tile-body">
                  <span className="overview-tile-swatches">
                    {palette.hex_colors.map((color, index) => (
                      <button
                        key={`${color}-${index}`}
                        type="button"
                        className={`palette-swatch palette-swatch-small ${
                          accentColor === color ? 'is-selected' : ''
                        }`}
                        style={{ background: color }}
                        onClick={() => onApplyAccent(color)}
                        aria-pressed={accentColor === color}
                        aria-label={`Tint page with ${color}`}
                        title="Tint page with this color"
                      />
                    ))}
                  </span>
                  <span className="overview-tile-note">{palette.vibe_name}</span>
                </dd>
              </div>
            </dl>

            {tintNote ? <p className="overview-note">{tintNote}</p> : null}

            <section className="threads-card" data-testid="threads-card" aria-live="polite">
              <div className="threads-head">
                <p className="overview-stage-label">
                  <SparkleIcon size={12} />
                  Past echoes
                </p>
                <button
                  type="button"
                  className="text-button"
                  onClick={findThreads}
                  disabled={threadsBusy || modelUnavailable || Boolean(busy)}
                >
                  {threadsBusy ? 'Looking…' : threads ? 'Check again' : 'Find past echoes'}
                </button>
              </div>
              <p className="overview-copy">
                {threads
                  ? 'Memories and exact quotes from your earlier entries that connect to today.'
                  : 'Optional: look for earlier journal entries that connect to what you wrote today.'}
              </p>
              {threadsBusy ? (
                <div className="overview-loading">
                  <span className="tiny-spinner" />
                  <span>Searching your earlier pages on this computer…</span>
                </div>
              ) : null}
              {threadsError ? (
                <p className="threads-empty" data-testid="threads-empty">
                  {threadsError}
                </p>
              ) : null}
              {threads && threads.links.length > 0 ? (
                <ul className="threads-links" data-testid="threads-links">
                  {threads.links.map((link) => (
                    <li key={`${link.date}-${link.anchor}`}>
                      <button
                        type="button"
                        className="threads-date"
                        onClick={() => onSelectDate?.(link.date)}
                      >
                        {formatLongDate(link.date)}
                      </button>
                      <blockquote className="threads-anchor">“{link.anchor}”</blockquote>
                      {link.note ? (
                        <span className="threads-note">{formatLinkNote(link.note)}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
              {threads && threads.links.length === 0 ? (
                <p className="threads-empty" data-testid="threads-empty">
                  No past entries closely match this page yet.
                </p>
              ) : null}
              {threads && threads.question ? (
                <div className="threads-question">
                  <p>{threads.question}</p>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => onAnswerQuestion?.(threads.question)}
                  >
                    Reflect on this
                  </button>
                </div>
              ) : null}
              {open && threadTraceSteps.length ? (
                <AgentTrace
                  steps={threadTraceSteps}
                  note="Every date and quote above came directly from your saved entries on this device."
                  summary="Show check details"
                />
              ) : null}
            </section>

            <div className="overview-final-actions">
              <button
                type="button"
                className="text-button"
                onClick={readAgain}
                disabled={Boolean(busy)}
                title="Re-read this page with the companion and refresh its mood, themes, and colors."
              >
                <RefreshIcon size={13} />
                Read again
              </button>
              <button type="button" className="button button-quiet" onClick={onClose}>
                <ChevronLeftIcon size={14} />
                Back to page
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
