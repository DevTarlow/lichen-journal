import React, { useEffect, useRef, useState } from 'react';
import { THEME_PALETTES } from '../lib/preferences.js';
import ModelAssetList from './ModelAssetList.jsx';
import {
  AlertIcon,
  CheckIcon,
  CopyIcon,
  CpuIcon,
  DownloadIcon,
  FolderIcon,
  InfoIcon,
  LockIcon,
  PaletteIcon,
  PhotoIcon,
  RefreshIcon,
  ShieldIcon,
  TrashIcon,
  XIcon
} from './Icons.jsx';

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function PathRow({ label, value, onCopy }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    const ok = await onCopy(value);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="path-row">
      <span className="path-label">{label}</span>
      <div className="path-value">
        <code title={value || ''}>{value || 'Unavailable'}</code>
        <button
          type="button"
          className="icon-button icon-button-small"
          onClick={copy}
          aria-label={`Copy ${label.toLowerCase()}`}
          title="Copy path"
        >
          {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
        </button>
      </div>
    </div>
  );
}

const SETTINGS_TABS = [
  { id: 'appearance', label: 'Appearance', icon: PaletteIcon },
  { id: 'features', label: 'Smart features', icon: CpuIcon },
  { id: 'backup', label: 'Backup & data', icon: FolderIcon },
  { id: 'privacy', label: 'Privacy & about', icon: ShieldIcon }
];

export default function SettingsModal({
  open,
  onClose,
  info,
  theme,
  preferences,
  onPreferencesChange,
  aiStatus,
  aiBusy,
  modelStatus,
  compute,
  computeBusy,
  onUseCpu,
  onTestGpu,
  onDownloadAsset,
  onCancelModel,
  onImportModelFile,
  onImportModelFolder,
  onCopy,
  onOpenFolder,
  onExport,
  onPurge,
  onOfflineCheck,
  onReloadModel
}) {
  const dialogRef = useRef(null);
  const busyRef = useRef(false);
  const purgeStepRef = useRef(0);
  const onCloseRef = useRef(onClose);
  const [activeTab, setActiveTab] = useState('appearance');
  const [purgeStep, setPurgeStep] = useState(0);
  const [purgeText, setPurgeText] = useState('');
  const [purging, setPurging] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [lastExport, setLastExport] = useState('');
  const [offlineResult, setOfflineResult] = useState(null);
  const [checkingOffline, setCheckingOffline] = useState(false);
  const [purgeError, setPurgeError] = useState('');
  const [exportError, setExportError] = useState('');
  const [computeError, setComputeError] = useState('');

  busyRef.current = purging || exporting;
  purgeStepRef.current = purgeStep;
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    setActiveTab('appearance');
    setPurgeStep(0);
    setPurgeText('');
    setOfflineResult(null);
    setLastExport('');
    setPurgeError('');
    setExportError('');
    setComputeError('');
    const previouslyFocused = document.activeElement;
    const timer = window.setTimeout(() => {
      const first = dialogRef.current?.querySelector('button, input, [tabindex="0"]');
      if (first) first.focus();
    }, 40);

    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !busyRef.current) {
        event.preventDefault();
        if (purgeStepRef.current === 1) {
          setPurgeStep(0);
          setPurgeText('');
        } else {
          onCloseRef.current();
        }
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll(
          'button:not([disabled]), input:not([disabled]), [href], select, textarea, summary, [tabindex]:not([tabindex="-1"])'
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
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  const stats = info?.stats;
  const modelBytes = aiStatus?.modelBytes ?? info?.modelBytes;
  const accelNoun = compute?.noun === 'graphics chip' ? 'graphics chip' : 'video card';
  const assetsMap = modelStatus?.assets || {};
  const ocrParts = [assetsMap.ocrModel, assetsMap.ocrProjector].filter(Boolean);
  const ocrInstalled = ocrParts.length > 0 && ocrParts.every((part) => part.state === 'ready');
  const ocrBusy = ocrParts.some(
    (part) =>
      part.state === 'downloading' || part.state === 'verifying' || part.state === 'installing'
  );
  const companionAsset = assetsMap.companion;
  const companionInstalled = companionAsset?.state === 'ready';
  const companionDownloading =
    companionAsset?.state === 'downloading' ||
    companionAsset?.state === 'verifying' ||
    companionAsset?.state === 'installing';
  const modelQueueBusy = Boolean(modelStatus?.busy || modelStatus?.downloading);

  const handleCopy = async (value) => {
    if (!value) return false;
    try {
      await onCopy(value);
      return true;
    } catch {
      return false;
    }
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    setExportError('');
    try {
      const result = await onExport();
      if (result && !result.canceled) {
        setLastExport(result.filePath || '');
      }
    } catch (error) {
      setExportError(error.message);
    } finally {
      setExporting(false);
    }
  };

  const handlePurge = async () => {
    if (purgeText.trim().toUpperCase() !== 'DELETE' || purging) return;
    setPurging(true);
    setPurgeError('');
    try {
      await onPurge();
      onCloseRef.current();
    } catch (error) {
      setPurgeError(error.message);
    } finally {
      setPurging(false);
    }
  };

  const handleOfflineCheck = async () => {
    if (checkingOffline) return;
    setCheckingOffline(true);
    setOfflineResult(null);
    try {
      const result = await onOfflineCheck();
      setOfflineResult(result);
    } catch (error) {
      setOfflineResult({ blocked: true, detail: error.message });
    } finally {
      setCheckingOffline(false);
    }
  };

  const handleComputeToggle = async (event) => {
    const wantsGpu = event.target.checked;
    setComputeError('');
    const result = wantsGpu ? await onTestGpu() : await onUseCpu();
    if (!result || result.ok !== true) {
      setComputeError(result?.message || 'The performance setting could not be changed.');
    }
  };

  const downloadOcrGroup = async () => {
    for (const id of ['ocrModel', 'ocrProjector']) {
      if (assetsMap[id]?.state === 'ready') continue;
      await onDownloadAsset?.(id);
    }
  };

  return (
    <div
      className="modal-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !purging && !exporting) onClose();
      }}
    >
      <div
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        ref={dialogRef}
      >
        <header className="modal-head">
          <div>
            <p className="eyebrow">Private &amp; offline on this computer</p>
            <h2 id="settings-title">Settings</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="Close settings"
            disabled={purging}
          >
            <XIcon size={18} />
          </button>
        </header>

        <nav className="settings-tabs" role="tablist" aria-label="Settings sections">
          {SETTINGS_TABS.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`settings-tab ${selected ? 'is-active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                <Icon size={14} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="modal-body">
          {activeTab === 'appearance' ? (
            <section className="settings-section" aria-labelledby="preferences-heading">
              <div className="settings-section-head">
                <h3 id="preferences-heading">
                  <PaletteIcon size={15} />
                  Appearance &amp; comfort
                </h3>
              </div>
              <p className="settings-copy">
                Choose how your journal looks and feels. Preferences stay saved on this computer.
              </p>

              <div className="preference-group">
                <span className="preference-label">Theme colors</span>
                <p className="preference-hint">
                  Tints the paper, buttons, and soft glow in both light and dark mode.
                </p>
                <div className="palette-options" role="group" aria-label="Theme color palette">
                  {THEME_PALETTES.map((option) => {
                    const selected = (preferences?.palette || 'lichen') === option.id;
                    const swatches = theme === 'dark' ? option.darkSwatches : option.swatches;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        className={`palette-option ${selected ? 'is-selected' : ''}`}
                        onClick={() => onPreferencesChange?.({ palette: option.id })}
                        aria-pressed={selected}
                      >
                        <span className="palette-option-dots" aria-hidden="true">
                          {swatches.map((color) => (
                            <span key={color} style={{ background: color }} />
                          ))}
                        </span>
                        <span className="palette-option-copy">
                          <strong>{option.name}</strong>
                          <span>{option.hint}</span>
                        </span>
                        {selected ? <CheckIcon size={13} className="palette-option-check" /> : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="preference-toggle" htmlFor="pref-page-turn">
                <span className="preference-text">
                  <span className="preference-label">Flip the page when you step away</span>
                  <span className="preference-hint">
                    Covers your writing when you switch apps or move your cursor outside the window.
                    This is a visual privacy cover, not a password lock.
                  </span>
                </span>
                <span className="switch">
                  <input
                    id="pref-page-turn"
                    type="checkbox"
                    checked={preferences?.pageTurn !== false}
                    onChange={(event) => onPreferencesChange?.({ pageTurn: event.target.checked })}
                  />
                  <span className="switch-track" aria-hidden="true">
                    <span className="switch-thumb" />
                  </span>
                </span>
              </label>

              <label className="preference-toggle" htmlFor="pref-reduce-motion">
                <span className="preference-text">
                  <span className="preference-label">Reduce motion</span>
                  <span className="preference-hint">
                    Turns off page-flip and fade animations.
                  </span>
                </span>
                <span className="switch">
                  <input
                    id="pref-reduce-motion"
                    type="checkbox"
                    checked={Boolean(preferences?.reduceMotion)}
                    onChange={(event) => onPreferencesChange?.({ reduceMotion: event.target.checked })}
                  />
                  <span className="switch-track" aria-hidden="true">
                    <span className="switch-thumb" />
                  </span>
                </span>
              </label>

              {compute?.canChooseGpu && compute?.modelPresent ? (
                <>
                  <label className="preference-toggle" htmlFor="pref-video-card">
                    <span className="preference-text">
                      <span className="preference-label">
                        Faster answers with my {accelNoun}
                      </span>
                      <span className="preference-hint">
                        Lets the companion and photo reader use your {accelNoun}. We&apos;ll run a
                        quick check before turning it on.
                      </span>
                    </span>
                    <span className="switch">
                      <input
                        id="pref-video-card"
                        type="checkbox"
                        checked={compute.mode === 'gpu' || Boolean(computeBusy)}
                        disabled={Boolean(computeBusy) || Boolean(aiBusy)}
                        onChange={handleComputeToggle}
                      />
                      <span className="switch-track" aria-hidden="true">
                        <span className="switch-thumb" />
                      </span>
                    </span>
                  </label>
                  <p className="settings-fineprint compute-fineprint" aria-live="polite">
                    {computeBusy
                      ? `Checking your ${accelNoun}…`
                      : compute.mode === 'gpu'
                        ? `Using your ${accelNoun}.`
                        : computeError ||
                          compute.lastError?.message ||
                          'Using the standard computer setting.'}
                  </p>
                </>
              ) : null}
            </section>
          ) : null}

          {activeTab === 'features' ? (
            <>
              <section className="settings-section" aria-labelledby="companion-heading">
                <div className="settings-section-head">
                  <h3 id="companion-heading">
                    <CpuIcon size={15} />
                    Core offline features
                  </h3>
                </div>
                <p className="settings-copy">
                  Downloaded once and run completely offline on this computer. Everything you write
                  and photograph stays private.
                </p>

                <div className="model-assets">
                  <div className={`model-asset ${companionInstalled ? 'is-ready' : ''}`}>
                    <div className="model-asset-icon" aria-hidden="true">
                      {companionInstalled ? <CheckIcon size={15} /> : <CpuIcon size={15} />}
                    </div>
                    <div className="model-asset-main">
                      <div className="model-asset-head">
                        <strong>Writing companion</strong>
                        <span className={`model-asset-state ${companionInstalled ? 'is-ok' : ''}`}>
                          {companionInstalled
                            ? 'Installed'
                            : companionDownloading
                              ? 'Downloading'
                              : 'Not installed'}
                        </span>
                      </div>
                      <p className="model-group-desc">
                        Reflection questions, mood &amp; theme summaries, colors, and past echoes.
                      </p>
                    </div>
                    <div className="model-asset-actions">
                      {companionDownloading ? (
                        <button
                          type="button"
                          className="button button-quiet button-small"
                          onClick={onCancelModel}
                        >
                          Cancel
                        </button>
                      ) : !companionInstalled ? (
                        <button
                          type="button"
                          className="button button-quiet button-small"
                          onClick={() => onDownloadAsset?.('companion')}
                          disabled={modelQueueBusy}
                        >
                          Download
                        </button>
                      ) : null}
                    </div>
                  </div>

                  <div className={`model-asset ${ocrInstalled ? 'is-ready' : ''}`}>
                    <div className="model-asset-icon" aria-hidden="true">
                      {ocrInstalled ? <CheckIcon size={15} /> : <PhotoIcon size={15} />}
                    </div>
                    <div className="model-asset-main">
                      <div className="model-asset-head">
                        <strong>Photo &amp; handwriting reader</strong>
                        <span className={`model-asset-state ${ocrInstalled ? 'is-ok' : ''}`}>
                          {ocrInstalled ? 'Installed' : ocrBusy ? 'Downloading' : 'Not installed'}
                        </span>
                      </div>
                      <p className="model-group-desc">
                        Turns photos of handwritten or printed pages into editable journal entries.
                      </p>
                    </div>
                    <div className="model-asset-actions">
                      {ocrBusy ? (
                        <button
                          type="button"
                          className="button button-quiet button-small"
                          onClick={onCancelModel}
                        >
                          Cancel
                        </button>
                      ) : !ocrInstalled ? (
                        <button
                          type="button"
                          className="button button-quiet button-small"
                          onClick={downloadOcrGroup}
                          disabled={modelQueueBusy}
                        >
                          Download
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              </section>

              <section className="settings-section" aria-labelledby="verification-heading">
                <div className="settings-section-head">
                  <h3 id="verification-heading">
                    <CheckIcon size={15} />
                    Extra handwriting accuracy (optional)
                  </h3>
                </div>
                <p className="settings-copy">
                  Optional downloads that double-check faint handwriting and describe sketches in
                  photos. Photo reading works fine without them.
                </p>
                <ModelAssetList
                  status={modelStatus}
                  assetIds={['visionProjector', 'jevJudge', 'jevProjector']}
                  onDownload={onDownloadAsset}
                  onCancel={onCancelModel}
                  onImportFile={onImportModelFile}
                  showFile={false}
                  compact
                />
              </section>

              <section className="settings-section" aria-label="Advanced file options">
                <details className="settings-disclosure">
                  <summary>Advanced file &amp; troubleshooting options</summary>
                  <div className="settings-disclosure-body">
                    <div className="settings-action-row">
                      <button
                        type="button"
                        className="button button-quiet button-small"
                        onClick={() => onImportModelFolder?.()}
                        disabled={modelQueueBusy}
                      >
                        Import files from a folder
                      </button>
                      <button
                        type="button"
                        className="button button-quiet button-small"
                        onClick={onReloadModel}
                        disabled={Boolean(aiBusy) || !aiStatus?.modelPresent}
                      >
                        <RefreshIcon size={13} />
                        {aiBusy === 'model' ? 'Restarting…' : 'Restart companion'}
                      </button>
                    </div>

                    <div className="model-facts">
                      <span className={`status-pill ${aiStatus?.modelPresent ? 'is-ok' : 'is-warn'}`}>
                        {aiStatus?.modelPresent ? 'Companion installed' : 'Companion missing'}
                      </span>
                      <span className="status-pill">{formatBytes(modelBytes)}</span>
                      <span className="status-pill">
                        {aiStatus?.backend === 'gpu' || aiStatus?.backend === 'vulkan' || aiStatus?.backend === 'metal'
                          ? 'Graphics chip'
                          : 'Standard computer'}
                      </span>
                    </div>

                    <ModelAssetList
                      status={modelStatus}
                      assetIds={['companion', 'ocrModel', 'ocrProjector']}
                      onDownload={onDownloadAsset}
                      onCancel={onCancelModel}
                      onImportFile={onImportModelFile}
                      compact
                    />

                    <PathRow label="Companion file" value={aiStatus?.modelPath || info?.modelPath} onCopy={handleCopy} />
                    <PathRow label="Photo reader" value={info?.ocrModelPath} onCopy={handleCopy} />
                    <PathRow label="Photo visual data" value={info?.ocrProjectorPath} onCopy={handleCopy} />
                    <PathRow label="Photo reader engine" value={info?.ocrRuntimePath} onCopy={handleCopy} />
                    <PathRow label="Handwriting clarity" value={info?.visionProjectorPath} onCopy={handleCopy} />
                    <PathRow label="Accuracy checker" value={info?.jevModelPath} onCopy={handleCopy} />
                    <PathRow label="Accuracy visual data" value={info?.jevProjectorPath} onCopy={handleCopy} />
                  </div>
                </details>
              </section>
            </>
          ) : null}

          {activeTab === 'backup' ? (
            <>
              <section className="settings-section" aria-labelledby="export-heading">
                <div className="settings-section-head">
                  <h3 id="export-heading">
                    <DownloadIcon size={15} />
                    Save a backup
                  </h3>
                </div>
                <p className="settings-copy">
                  Save a backup ZIP with a readable text file for every day plus your tags and moods.
                </p>
                <div className="settings-action-row">
                  <button
                    type="button"
                    className="button button-primary"
                    onClick={handleExport}
                    disabled={exporting}
                  >
                    {exporting ? <span className="tiny-spinner" /> : <DownloadIcon size={15} />}
                    {exporting ? 'Preparing backup…' : 'Save backup (ZIP)'}
                  </button>
                  {lastExport ? <span className="export-path" title={lastExport}>{lastExport}</span> : null}
                  {exportError ? <span className="error-line">{exportError}</span> : null}
                </div>
              </section>

              <section className="settings-section" aria-labelledby="storage-heading">
                <div className="settings-section-head">
                  <h3 id="storage-heading">
                    <FolderIcon size={15} />
                    Where your journal lives
                  </h3>
                  <button type="button" className="button button-quiet button-small" onClick={onOpenFolder}>
                    <FolderIcon size={13} />
                    Open folder
                  </button>
                </div>
                <p className="settings-copy">
                  Everything lives in one private file on this computer.
                </p>
                <div className="stat-grid">
                  <div>
                    <span>Entries</span>
                    <strong>{stats?.entryCount ?? '—'}</strong>
                  </div>
                  <div>
                    <span>Words</span>
                    <strong>{(stats?.wordCount || 0).toLocaleString()}</strong>
                  </div>
                  <div>
                    <span>Journal size</span>
                    <strong>{formatBytes(stats?.vaultBytes ?? stats?.dbBytes)}</strong>
                  </div>
                </div>
                <PathRow label="Journal file" value={info?.dbPath} onCopy={handleCopy} />
                <PathRow label="Journal folder" value={info?.vaultDir} onCopy={handleCopy} />
                <PathRow label="App data folder" value={info?.userDataPath} onCopy={handleCopy} />
                <p className="settings-fineprint">
                  Lichen Journal does not add its own file password. Anyone who can log into your
                  computer account can read these files—turn on your computer&apos;s built-in disk
                  encryption to protect them.
                </p>
              </section>

              <section className="settings-section danger-section" aria-labelledby="danger-heading">
                <div className="settings-section-head">
                  <h3 id="danger-heading">
                    <TrashIcon size={15} />
                    Delete entire journal
                  </h3>
                </div>
                {purgeStep === 0 ? (
                  <>
                    <p className="settings-copy">
                      Permanently deletes every entry, tag, reflection, and color palette from this
                      computer. Save a backup first if you might want a copy.
                    </p>
                    <button type="button" className="button button-danger" onClick={() => setPurgeStep(1)}>
                      <TrashIcon size={14} />
                      Delete entire journal…
                    </button>
                  </>
                ) : (
                  <div className="purge-confirm" role="alert">
                    <div className="purge-warning">
                      <AlertIcon size={18} />
                      <div>
                        <strong>
                          Delete {stats?.entryCount ?? 0} {(stats?.entryCount ?? 0) === 1 ? 'entry' : 'entries'} forever?
                        </strong>
                        <p>
                          Your journal file will be erased and replaced with a blank journal. This
                          cannot be undone.
                        </p>
                      </div>
                    </div>
                    <div className="purge-actions">
                      <button
                        type="button"
                        className="button button-quiet button-small"
                        onClick={handleExport}
                        disabled={exporting || purging}
                      >
                        <DownloadIcon size={13} />
                        Save backup first
                      </button>
                      <button
                        type="button"
                        className="button button-quiet button-small"
                        onClick={() => {
                          setPurgeStep(0);
                          setPurgeText('');
                        }}
                        disabled={purging}
                      >
                        Cancel
                      </button>
                    </div>
                    <label className="purge-label" htmlFor="purge-confirmation">
                      Type <strong>DELETE</strong> to confirm
                    </label>
                    <input
                      id="purge-confirmation"
                      className="purge-input"
                      value={purgeText}
                      onChange={(event) => setPurgeText(event.target.value)}
                      placeholder="DELETE"
                      autoComplete="off"
                      spellCheck="false"
                      disabled={purging}
                    />
                    <button
                      type="button"
                      className="button button-danger"
                      onClick={handlePurge}
                      disabled={purgeText.trim().toUpperCase() !== 'DELETE' || purging}
                    >
                      {purging ? <span className="tiny-spinner" /> : <TrashIcon size={14} />}
                      {purging ? 'Deleting journal…' : 'Permanently delete journal'}
                    </button>
                    {purgeError ? <p className="offline-result is-open">{purgeError}</p> : null}
                  </div>
                )}
              </section>
            </>
          ) : null}

          {activeTab === 'privacy' ? (
            <>
              <section className="settings-section" aria-labelledby="security-heading">
                <div className="settings-section-head">
                  <h3 id="security-heading">
                    <ShieldIcon size={15} />
                    Offline by design
                  </h3>
                </div>
                <ul className="security-list">
                  <li>Your writing stays on this computer and is never uploaded anywhere.</li>
                  <li>No accounts, analytics, crash reports, cloud sync, or auto-updaters.</li>
                  <li>Smart features only download when you press Download; after that, no internet is used.</li>
                  <li>All fonts and icons live inside the app—nothing is fetched from the web.</li>
                </ul>
                <button
                  type="button"
                  className="button button-primary button-small"
                  onClick={handleOfflineCheck}
                  disabled={checkingOffline}
                >
                  {checkingOffline ? <span className="tiny-spinner" /> : <LockIcon size={13} />}
                  {checkingOffline ? 'Testing…' : 'Test offline protection'}
                </button>
                {offlineResult ? (
                  <p className={`offline-result ${offlineResult.blocked ? 'is-blocked' : 'is-open'}`}>
                    {offlineResult.blocked ? <CheckIcon size={14} /> : <AlertIcon size={14} />}
                    {offlineResult.blocked
                      ? 'Passed. Outbound network connections are blocked.'
                      : 'Unexpected: a network test reached outside. Do not trust this build.'}
                  </p>
                ) : null}
              </section>

              <section className="settings-section about-section" aria-labelledby="about-heading">
                <div className="settings-section-head">
                  <h3 id="about-heading">
                    <InfoIcon size={15} />
                    About
                  </h3>
                </div>
                <p className="about-tagline">
                  Lichen Journal · Private daily writing. Everything you write stays on this
                  computer. No subscriptions.
                </p>
                <div className="about-grid">
                  <span>Version</span>
                  <strong>{info?.appVersion || '—'}</strong>
                  <span>License</span>
                  <strong>Open source (GPLv3)</strong>
                </div>
                <details className="settings-disclosure">
                  <summary>System details</summary>
                  <div className="settings-disclosure-body">
                    <div className="about-grid">
                      <span>Platform</span>
                      <strong>{info ? `${info.platform} ${info.arch}` : '—'}</strong>
                      <span>Runtime</span>
                      <strong>{info?.electron ? `Electron ${info.electron}` : '—'}</strong>
                      <span>Storage format</span>
                      <strong>v{stats?.schemaVersion ?? 1}</strong>
                    </div>
                  </div>
                </details>
              </section>
            </>
          ) : null}
        </div>

        <footer className="modal-foot">
          <span className="modal-foot-note">
            <LockIcon size={12} />
            No cloud. No account. No tracking.
          </span>
          <button type="button" className="button button-quiet" onClick={onClose} disabled={purging}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
