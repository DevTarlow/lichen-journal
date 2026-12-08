import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { formatLongDate, todayISO } from '../lib/dates.js';
import { countWords } from '../lib/text.js';
import AgentTrace from './AgentTrace.jsx';
import {
  AlertIcon,
  CheckIcon,
  LockIcon,
  PhotoIcon,
  XIcon
} from './Icons.jsx';

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function makeRequestId() {
  return `photo-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

const ATTEMPT_LABELS = {
  original: 'first read',
  levels: 'adjusted lighting',
  'levels-sharpen': 'sharpened text',
  upscale: 'zoomed in',
  vision: 'extra clarity check'
};

const STAGE_LABELS = {
  'Read the page': 'Read the page',
  'Checked each passage': 'Checked each section',
  'Repaired doubtful lines': 'Re-checked faint lines',
  'Checked the rest structurally': 'Used quick layout check for the rest'
};

function formatTraceDetail(detail) {
  if (!detail) return '';
  return String(detail)
    .replace(/\bsecond-check reader\b/gi, 'extra accuracy check')
    .replace(/\bstructural check\b/gi, 'quick layout check')
    .replace(/\bno verification reader installed\b/gi, 'extra accuracy check not installed')
    .replace(/\bpassages\b/gi, 'sections')
    .replace(/\bpassage\b/gi, 'section');
}

function summaryLine(summary) {
  if (!summary || !summary.total) return '';
  const parts = [`${summary.verified} of ${plural(summary.total, 'section', 'sections')} read clearly`];
  if (summary.repaired) {
    parts.push(`${summary.repaired} fixed automatically`);
  }
  if (summary.visualNotes) {
    parts.push(`${plural(summary.visualNotes, 'sketch', 'sketches')} described`);
  }
  if (summary.needsReview) {
    parts.push(
      summary.needsReview === 1
        ? '1 line to double-check'
        : `${summary.needsReview} lines to double-check`
    );
  }
  return parts.join(' · ');
}

export default function PhotoImportModal({
  open,
  defaultDate,
  onClose,
  onAdd,
  onNotify,
  onOpenSettings,
  onOpenModelSetup
}) {
  const dialogRef = useRef(null);
  const modalBodyRef = useRef(null);
  const chooseRef = useRef(null);
  const textareaRef = useRef(null);
  const reviewRef = useRef(null);
  const shouldScrollReviewRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const activeRequestRef = useRef(null);
  const savingRef = useRef(false);

  const [date, setDate] = useState(defaultDate || todayISO());
  const [existing, setExisting] = useState(null);
  const [loadingExisting, setLoadingExisting] = useState(false);
  const [status, setStatus] = useState(null);
  const [token, setToken] = useState(null);
  const [photo, setPhoto] = useState(null);
  const [text, setText] = useState('');
  const [phase, setPhase] = useState('pick');
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [requestId, setRequestId] = useState('');
  const [fallbackNote, setFallbackNote] = useState('');
  const [progress, setProgress] = useState(null);
  const [agent, setAgent] = useState(null);
  const [processedBanner, setProcessedBanner] = useState(null);
  const [addedNotes, setAddedNotes] = useState(() => new Set());

  onCloseRef.current = onClose;
  savingRef.current = saving;

  const reset = useCallback(
    (nextDate) => {
      setDate(nextDate || todayISO());
      setExisting(null);
      setStatus(null);
      setToken(null);
      setPhoto(null);
      setText('');
      setPhase('pick');
      setError('');
      setFallbackNote('');
      setPicking(false);
      setSaving(false);
      setElapsed(0);
      setRequestId('');
      setProgress(null);
      setAgent(null);
      setProcessedBanner(null);
      setAddedNotes(new Set());
    },
    []
  );

  useEffect(() => {
    if (!open) return undefined;
    reset(defaultDate || todayISO());
    const previouslyFocused = document.activeElement;
    const timer = window.setTimeout(() => chooseRef.current?.focus(), 40);

    api.ocr
      .status()
      .then((next) => setStatus(next))
      .catch(() => setStatus(null));

    let offProgress = () => {};
    try {
      offProgress = api.ocr.onProgress((payload) => {
        if (!payload || payload.requestId !== activeRequestRef.current) return;
        setProgress(payload);
      });
    } catch {
      // The bridge is absent in a plain browser preview.
    }

    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !savingRef.current) {
        event.preventDefault();
        if (activeRequestRef.current) {
          api.ocr.cancel(activeRequestRef.current).catch(() => {});
          activeRequestRef.current = null;
        }
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select, [tabindex]:not([tabindex="-1"])'
        )
      ).filter((element) => element.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', handleKeyDown);
      offProgress();
      if (activeRequestRef.current) {
        const active = activeRequestRef.current;
        activeRequestRef.current = null;
        api.ocr.cancel(active).catch(() => {});
      }
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus();
      }
    };
  }, [defaultDate, open, reset]);

  useEffect(() => {
    if (!open) return undefined;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setLoadingExisting(false);
      setExisting(null);
      return undefined;
    }
    let cancelled = false;
    setLoadingExisting(true);
    api.vault
      .get(date)
      .then((result) => {
        if (!cancelled) setExisting(result.entry || null);
      })
      .catch(() => {
        if (!cancelled) setExisting(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingExisting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [date, open]);

  useEffect(() => {
    if (phase !== 'reading') return undefined;
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (phase !== 'review' || !shouldScrollReviewRef.current) return;
    shouldScrollReviewRef.current = false;
    const body = modalBodyRef.current;
    const target = reviewRef.current;
    if (!body || !target) return;
    const reduceMotion = document.documentElement.dataset.reduceMotion === 'true';
    const top = Math.max(0, target.offsetTop - 12);
    if (typeof body.scrollTo === 'function') {
      body.scrollTo({ top, behavior: reduceMotion ? 'auto' : 'smooth' });
    } else {
      body.scrollTop = top;
    }
  }, [phase]);

  const dateValid = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const ocrReady = Boolean(
    status?.runtimePresent && status?.modelPresent && status?.projectorPresent
  );

  const reviewRegions = useMemo(
    () => (agent?.regions || []).filter((region) => region.status === 'needs-review'),
    [agent]
  );
  const sketchNotes = useMemo(
    () => (agent?.regions || []).filter((region) => region.status === 'visual' && region.visualNote),
    [agent]
  );
  const agentSummary = summaryLine(agent?.summary);
  const agentNote = useMemo(() => {
    const notes = agent?.notes || [];
    return notes.length ? notes.join(' ') : '';
  }, [agent]);
  const traceSteps = useMemo(() => {
    const stages = agent?.trace?.stages || [];
    const steps = stages.map((stage) => ({
      label: STAGE_LABELS[stage.label] || stage.label,
      detail: formatTraceDetail(stage.detail)
    }));
    const traceRegions = Array.isArray(agent?.trace?.regions) ? agent.trace.regions : [];
    for (const region of traceRegions) {
      const attempts = Array.isArray(region.attempts) ? region.attempts : [];
      const scores = attempts
        .filter((attempt) => Number.isFinite(attempt.score))
        .map((attempt) => {
          const pct = `${Math.round(attempt.score * 100)}%`;
          const label = ATTEMPT_LABELS[attempt.label] || attempt.label;
          return label && attempt.label !== 'original' ? `${pct} (${label})` : pct;
        });
      const statusLabel =
        region.status === 'healed'
          ? 'fixed automatically'
          : region.status === 'visual'
            ? 'sketch described'
            : region.status === 'needs-review'
              ? 'double-check'
              : 'clear';
      const detailParts = [];
      if (scores.length) detailParts.push(scores.join(' → '));
      detailParts.push(statusLabel);
      steps.push({
        label: `Section ${Number(region.index) + 1}`,
        detail: detailParts.join(' · ')
      });
    }
    if (agent?.trace?.backend) {
      steps.push({
        label: 'Read using',
        detail: agent.trace.backend === 'gpu' ? 'Graphics chip' : 'This computer'
      });
    }
    return steps;
  }, [agent]);

  const choosePhoto = useCallback(async () => {
    if (picking) return;
    setPicking(true);
    setError('');
    try {
      const result = await api.ocr.pickImage();
      if (!result || result.canceled) return;
      setToken(result.token);
      setPhoto(result);
      setText('');
      setPhase('pick');
      setRequestId('');
      setProgress(null);
      setAgent(null);
      setProcessedBanner(null);
      setAddedNotes(new Set());
    } catch (err) {
      setError(err.message || 'That photo could not be opened.');
    } finally {
      setPicking(false);
    }
  }, [picking]);

  const readPhoto = useCallback(async () => {
    if (!token || phase === 'reading' || !ocrReady) return;
    const id = makeRequestId();
    activeRequestRef.current = id;
    setRequestId(id);
    setPhase('reading');
    setError('');
    setFallbackNote('');
    setElapsed(0);
    setProgress(null);
    setAgent(null);
    setProcessedBanner(null);
    try {
      const result = await api.ocr.recognize(token, id);
      const nextText = result.text || '';
      const wordCount = countWords(nextText);
      setText(nextText);
      setAgent({
        regions: Array.isArray(result.regions) ? result.regions : [],
        summary: result.summary || null,
        trace: result.trace || null,
        notes: Array.isArray(result.notes) ? result.notes : []
      });
      setFallbackNote(
        result.fallback
          ? "Your video card couldn't help with this photo, so it was read the standard way."
          : ''
      );
      shouldScrollReviewRef.current = true;
      setProcessedBanner({ words: wordCount });
      setPhase('review');
      onNotify?.(
        `Image processed — ${wordCount} ${wordCount === 1 ? 'word' : 'words'} ready to review.`,
        'success'
      );
    } catch (err) {
      if (err.code !== 'OCR_CANCELLED') {
        setError(err.message || 'The photo could not be read.');
        setPhase('error');
      } else {
        setPhase('pick');
      }
    } finally {
      setProgress(null);
      if (activeRequestRef.current === id) activeRequestRef.current = null;
    }
  }, [ocrReady, onNotify, phase, token]);

  const cancelRead = useCallback(async () => {
    const id = requestId || activeRequestRef.current;
    if (!id) return;
    try {
      await api.ocr.cancel(id);
    } catch {
      // The request may already have finished.
    }
    activeRequestRef.current = null;
    setProgress(null);
    setPhase('review');
  }, [requestId]);

  const savePage = useCallback(async () => {
    if (!dateValid || !text.trim() || saving) return;
    setSaving(true);
    setError('');
    try {
      await onAdd({ date, text });
      onCloseRef.current();
    } catch (err) {
      setError(err.message || 'The page could not be saved.');
    } finally {
      setSaving(false);
    }
  }, [date, dateValid, onAdd, saving, text]);

  const focusRegion = useCallback((region) => {
    const node = textareaRef.current;
    if (!node) return;
    node.focus();
    if (
      Number.isInteger(region.start) &&
      Number.isInteger(region.end) &&
      region.end > region.start
    ) {
      node.setSelectionRange(region.start, region.end);
    }
    node.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, []);

  const addSketchCaption = useCallback((region) => {
    if (!region.visualNote) return;
    setText((current) => {
      const base = current.trimEnd();
      const caption = `Drawing: ${region.visualNote}`;
      return base ? `${base}\n\n${caption}` : caption;
    });
    setAddedNotes((current) => {
      const next = new Set(current);
      next.add(region.index);
      return next;
    });
  }, []);

  const dismiss = () => {
    if (saving) return;
    if (activeRequestRef.current) {
      api.ocr.cancel(activeRequestRef.current).catch(() => {});
      activeRequestRef.current = null;
    }
    onCloseRef.current();
  };

  if (!open) return null;

  const words = countWords(text);
  const hasExisting = Boolean(existing && String(existing.body || '').trim());
  const totalBytes = Number(photo?.bytes) || 0;
  const reading = phase === 'reading';
  const review = phase === 'review';

  return (
    <div
      className="modal-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) dismiss();
      }}
    >
      <div
        className="settings-modal photo-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="photo-import-title"
        ref={dialogRef}
      >
        <header className="modal-head">
          <div>
            <p className="eyebrow">
              <PhotoIcon size={12} />
              Import from a photo
            </p>
            <h2 id="photo-import-title">Add a handwritten or printed page</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={dismiss}
            aria-label="Close photo import"
            disabled={saving}
          >
            <XIcon size={18} />
          </button>
        </header>

        <div className="modal-body photo-modal-body" ref={modalBodyRef}>
          <p className="settings-copy photo-intro">
            Choose a photo of a journal page. It is read privately on this computer—the photo itself
            is never uploaded or saved.
          </p>

          <div className="photo-date-row">
            <label className="photo-date-label" htmlFor="photo-date">
              Page date
            </label>
            <input
              id="photo-date"
              type="date"
              value={date}
              min="1900-01-01"
              max="2100-12-31"
              onChange={(event) => setDate(event.target.value)}
              disabled={reading || saving}
            />
            <span className="photo-date-note">
              {!dateValid
                ? 'Choose a day for this page.'
                : loadingExisting
                  ? 'Checking this day…'
                  : hasExisting
                    ? 'This day already has words. New text is added below them.'
                    : `A new page for ${formatLongDate(date)}.`}
            </span>
          </div>

          <div className="photo-stage">
            <div className={`photo-preview ${photo ? 'has-photo' : ''}`}>
              {photo ? (
                <>
                  <img src={photo.previewDataUrl} alt="Selected page preview" />
                  <div className="photo-file-meta">
                    <strong title={photo.fileName}>{photo.fileName}</strong>
                    <span>
                      {photo.width} × {photo.height} · {formatBytes(totalBytes)}
                    </span>
                  </div>
                </>
              ) : (
                <div className="photo-placeholder">
                  <PhotoIcon size={34} />
                  <p>No photo chosen yet.</p>
                  <span>A clear, evenly lit page works best.</span>
                </div>
              )}
            </div>

            <div className="photo-controls">
              <button
                ref={chooseRef}
                type="button"
                className="button button-quiet"
                onClick={choosePhoto}
                disabled={picking || reading || saving}
              >
                <PhotoIcon size={15} />
                {picking ? 'Opening…' : photo ? 'Choose another photo' : 'Choose a photo'}
              </button>

              {!ocrReady ? (
                <div className="photo-warning" role="alert">
                  <AlertIcon size={16} />
                  <div>
                    <p>
                      The photo reader isn&apos;t set up yet. Download it once to turn photos of
                      handwritten or printed pages into text.
                    </p>
                    <div className="alert-actions">
                      {typeof onOpenModelSetup === 'function' ? (
                        <button
                          type="button"
                          className="text-button"
                          onClick={onOpenModelSetup}
                        >
                          Set up photo reader
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="text-button"
                        onClick={onOpenSettings}
                      >
                        Settings
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              <p className="photo-privacy-note">
                <LockIcon size={12} />
                Read privately on this computer. The photo is removed from memory when you close
                this window.
              </p>
            </div>
          </div>

          {review || Boolean(text) ? (
            <div className="photo-review" ref={reviewRef}>
              {processedBanner ? (
                <div
                  className="photo-processed-alert"
                  role="status"
                  data-testid="photo-processed-alert"
                >
                  <CheckIcon size={14} />
                  <span>
                    Image processed — {processedBanner.words.toLocaleString()}{' '}
                    {processedBanner.words === 1 ? 'word' : 'words'} ready to review below.
                  </span>
                </div>
              ) : null}
              <div className="photo-review-head">
                <label htmlFor="photo-page-text">
                  {review ? 'Check the words before saving' : 'Page text'}
                </label>
                <span>
                  {words.toLocaleString()} {words === 1 ? 'word' : 'words'}
                </span>
              </div>
              {fallbackNote ? (
                <p className="photo-fallback-note">{fallbackNote}</p>
              ) : null}
              {agentSummary ? (
                <p className="photo-agent-summary" data-testid="photo-agent-summary">
                  {agentSummary}
                </p>
              ) : null}
              {agentNote ? <p className="photo-agent-note">{agentNote}</p> : null}

              {reviewRegions.length ? (
                <div className="ocr-review-list" data-testid="ocr-review-list">
                  <p className="ocr-review-heading">
                    {reviewRegions.length === 1
                      ? 'One line to double-check'
                      : 'A few lines to double-check'}
                  </p>
                  {reviewRegions.map((region) => (
                    <button
                      key={`region-${region.index}`}
                      type="button"
                      className="ocr-review-region"
                      data-testid="ocr-review-region"
                      onClick={() => focusRegion(region)}
                    >
                      {region.cropDataUrl ? (
                        <img
                          className="ocr-review-crop"
                          data-testid="ocr-review-crop"
                          src={region.cropDataUrl}
                          alt={`Photo snippet for line ${region.index + 1}`}
                        />
                      ) : (
                        <span className="ocr-review-crop is-missing" aria-hidden="true" />
                      )}
                      <span className="ocr-review-copy">
                        <strong>Line {region.index + 1}</strong>
                        <span>
                          {region.text
                            ? `Read as “${region.text}”`
                            : 'No words were read from this line.'}
                        </span>
                        <span className="ocr-review-confidence">
                          {Number.isFinite(region.confidence)
                            ? `${Math.round(region.confidence * 100)}% sure · click to jump to this line`
                            : 'click to jump to this line'}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}

              {sketchNotes.length ? (
                <div className="ocr-visual-notes" data-testid="ocr-visual-notes">
                  {sketchNotes.map((region) => (
                    <div key={`sketch-${region.index}`} className="ocr-visual-note">
                      <span className="ocr-visual-note-label">
                        Sketch {region.index + 1}
                      </span>
                      <p>{region.visualNote}</p>
                      <button
                        type="button"
                        className="text-button"
                        data-testid="ocr-visual-note-add"
                        onClick={() => addSketchCaption(region)}
                        disabled={addedNotes.has(region.index)}
                      >
                        {addedNotes.has(region.index) ? 'Caption added' : 'Add caption to the page'}
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}

              <textarea
                id="photo-page-text"
                className="photo-text"
                ref={textareaRef}
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                  if (phase === 'pick' && event.target.value.trim()) setPhase('review');
                }}
                placeholder={
                  ocrReady
                    ? 'The words from your photo will appear here. You can edit them.'
                    : 'You can type the page here.'
                }
                maxLength={200_000}
                disabled={reading || saving}
                spellCheck="true"
              />
              <p className="photo-review-hint">
                {hasExisting
                  ? 'These words will be added below the page that already exists for this day.'
                  : 'These words will become the page for this day.'}{' '}
                You can keep editing after it is added.
              </p>
              {agent && traceSteps.length ? (
                <AgentTrace
                  steps={traceSteps}
                  note={
                    agent.trace?.judge === 'jev'
                      ? 'Checked against the photo by the extra accuracy checker. Every quote above is from your page.'
                      : agent.trace?.judge === 'structural'
                        ? 'Checked by layout without the extra accuracy checker. Uncertain lines are marked above.'
                        : ''
                  }
                  summary="Show check details"
                />
              ) : null}
            </div>
          ) : null}

          {reading ? (
            <div className="photo-reading" aria-live="polite">
              <span className="tiny-spinner" />
              <div>
                <strong>{progress?.message || 'Reading the page on this computer…'}</strong>
                <span>
                  {progress?.regionsTotal
                    ? `${Math.min(progress.regionIndex || 0, progress.regionsTotal)} of ${progress.regionsTotal} sections. `
                    : ''}
                  {elapsed > 0 ? `${elapsed}s elapsed. ` : ''}
                  The first read takes a little longer while the reader starts up.
                </span>
              </div>
            </div>
          ) : null}

          {error ? (
            <div className="reflection-answer-error" role="alert">
              <AlertIcon size={14} />
              <div>
                <span>{error}</span>
                {phase === 'error' ? (
                  <button
                    type="button"
                    className="text-button photo-type-fallback"
                    onClick={() => setPhase('review')}
                  >
                    Type it myself instead
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        <footer className="modal-foot photo-modal-foot">
          <span className="modal-foot-note">
            <LockIcon size={12} />
            Never uploaded, never trained on.
          </span>
          <div className="photo-actions">
            <button
              type="button"
              className="button button-quiet"
              onClick={dismiss}
              disabled={saving}
            >
              Cancel
            </button>
            {reading ? (
              <button type="button" className="button button-quiet" onClick={cancelRead}>
                <XIcon size={14} />
                Stop reading
              </button>
            ) : phase === 'error' ? (
              <button
                type="button"
                className="button button-primary"
                onClick={readPhoto}
                disabled={!token || !ocrReady || saving}
              >
                <PhotoIcon size={14} />
                Try reading again
              </button>
            ) : (
              <button
                type="button"
                className="button button-primary"
                onClick={review ? savePage : readPhoto}
                disabled={
                  saving ||
                  !dateValid ||
                  (review ? !text.trim() : !token || !ocrReady || reading)
                }
              >
                {saving ? (
                  <span className="tiny-spinner" />
                ) : review ? (
                  <CheckIcon size={14} />
                ) : (
                  <PhotoIcon size={14} />
                )}
                {saving
                  ? 'Adding…'
                  : review
                    ? 'Add to journal'
                    : 'Read this page'}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
