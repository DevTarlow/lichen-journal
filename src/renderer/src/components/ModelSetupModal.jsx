import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertIcon, CheckIcon, CpuIcon, LockIcon, PhotoIcon, XIcon } from './Icons.jsx';

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(0)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function groupState(parts) {
  if (!parts.length) return 'missing';
  if (parts.every((part) => part.state === 'ready')) return 'ready';
  if (parts.some((part) => part.state === 'downloading')) return 'downloading';
  if (parts.some((part) => part.state === 'verifying')) return 'verifying';
  if (parts.some((part) => part.state === 'installing')) return 'installing';
  if (parts.some((part) => part.state === 'error')) return 'error';
  if (parts.some((part) => part.state === 'invalid')) return 'invalid';
  if (parts.some((part) => part.state === 'paused')) return 'paused';
  return 'missing';
}

function groupStateLabel(state) {
  switch (state) {
    case 'ready':
      return 'Installed';
    case 'downloading':
      return 'Downloading';
    case 'verifying':
      return 'Checking';
    case 'installing':
      return 'Finishing';
    case 'paused':
      return 'Paused';
    case 'invalid':
      return 'Needs a fresh copy';
    case 'error':
      return 'Download failed';
    default:
      return 'Not installed';
  }
}

export default function ModelSetupModal({
  open,
  status,
  onClose,
  onDownloadAll,
  onDownload,
  onCancel,
  onImportFolder
}) {
  const dialogRef = useRef(null);
  const primaryRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const closeRef = useRef(null);
  const [actionError, setActionError] = useState('');

  const allReady = Boolean(status?.allReady);
  const modelBusy = Boolean(status?.busy || status?.downloading);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    setActionError('');
    const previouslyFocused = document.activeElement;
    const timer = window.setTimeout(() => primaryRef.current?.focus(), 40);

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (closeRef.current) closeRef.current();
        else onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select, summary, [tabindex]:not([tabindex="-1"])'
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

  const run = useCallback(async (operation) => {
    setActionError('');
    try {
      return await operation();
    } catch (error) {
      setActionError(error.message || 'The smart features could not be downloaded.');
      return null;
    }
  }, []);

  const close = useCallback(async () => {
    if (modelBusy && onCancel) {
      try {
        await onCancel();
      } catch {
        // Closing must not be blocked by a cancellation failure.
      }
    }
    onCloseRef.current();
  }, [modelBusy, onCancel]);
  closeRef.current = close;

  const downloadGroup = useCallback(
    async (assetIds) => {
      await run(async () => {
        for (const id of assetIds) {
          const asset = status?.assets?.[id];
          if (asset && asset.state === 'ready') continue;
          await onDownload(id);
        }
      });
    },
    [onDownload, run, status?.assets]
  );

  const handlePrimary = useCallback(async () => {
    setActionError('');
    if (!allReady) {
      await run(() => onDownloadAll());
      return;
    }
    onCloseRef.current();
  }, [allReady, onDownloadAll, run]);

  if (!open) return null;

  const assetsMap = status?.assets || {};
  const requiredAssets = Object.values(assetsMap).filter((asset) => !asset.optional);
  const missing = requiredAssets.filter((asset) => asset.state !== 'ready');
  const progress = Math.max(0, Math.min(100, Number(status?.progress) || 0));
  const totalBytes = Number(status?.totalBytes) || 0;

  const featureGroups = [
    {
      id: 'companion-group',
      title: 'Writing companion',
      description: 'Offers reflection questions, mood & theme summaries, colors, and past echoes.',
      icon: CpuIcon,
      parts: [assetsMap.companion].filter(Boolean)
    },
    {
      id: 'photo-group',
      title: 'Photo & handwriting reader',
      description: 'Reads handwritten or printed journal pages from photos.',
      icon: PhotoIcon,
      parts: [assetsMap.ocrModel, assetsMap.ocrProjector].filter(Boolean)
    }
  ].filter((group) => group.parts.length > 0);

  const primaryLabel = !allReady
    ? modelBusy
      ? 'Downloading…'
      : `Download features (${formatBytes(totalBytes)})`
    : 'Start journaling';

  return (
    <div
      className="modal-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        className="settings-modal model-setup-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="model-setup-title"
        data-testid="model-setup"
        data-state={allReady ? 'ready' : 'setup'}
        ref={dialogRef}
      >
        <header className="modal-head">
          <div>
            <p className="eyebrow">One-time download</p>
            <h2 id="model-setup-title" data-testid="model-setup-title">
              {allReady ? 'You’re all set.' : 'Turn on smart features'}
            </h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={close}
            aria-label="Close setup"
            data-testid="model-setup-close"
          >
            <XIcon size={18} />
          </button>
        </header>

        <div className="modal-body model-setup-body">
          {!status ? (
            <p className="model-assets-loading" aria-live="polite">
              Checking what&apos;s already installed…
            </p>
          ) : allReady ? (
            <div className="model-setup-ready" role="status">
              <strong>Everything is installed.</strong>
              <p>
                Your writing companion and photo reader now work completely offline on this
                computer. You can adjust graphics acceleration anytime in Settings.
              </p>
            </div>
          ) : (
            <>
              <p className="settings-copy model-setup-intro" data-testid="model-setup-intro">
                Download these once so your writing companion and photo reader work privately on
                this computer with no internet needed afterward.
              </p>
              <div className="model-setup-summary">
                <span>
                  {formatBytes(status?.downloadedBytes || 0)} of {formatBytes(totalBytes)}
                </span>
                <strong>{progress}%</strong>
              </div>
              <div
                className="model-progress-track model-setup-progress"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress}
                aria-label="Overall download progress"
              >
                <span style={{ width: `${Math.max(2, progress)}%` }} />
              </div>

              <div className="model-assets">
                {featureGroups.map((group) => {
                  const Icon = group.icon;
                  const state = groupState(group.parts);
                  const ready = state === 'ready';
                  const active =
                    state === 'downloading' || state === 'verifying' || state === 'installing';
                  const bytesDone = group.parts.reduce(
                    (sum, part) => sum + (Number(part.bytesDownloaded) || 0),
                    0
                  );
                  const bytesExpected = group.parts.reduce(
                    (sum, part) => sum + (Number(part.expectedBytes) || 0),
                    0
                  );
                  const groupProgress =
                    bytesExpected > 0
                      ? Math.min(100, Math.round((bytesDone / bytesExpected) * 100))
                      : 0;
                  const groupError = group.parts.find((part) => part.error)?.error;
                  const groupActiveHere = group.parts.some(
                    (part) => status.downloading === part.id
                  );
                  const blocked = modelBusy && !groupActiveHere;

                  return (
                    <div
                      key={group.id}
                      className={`model-asset is-${state}`}
                      data-testid={group.id}
                      data-state={state}
                    >
                      <div className="model-asset-icon" aria-hidden="true">
                        {ready ? <CheckIcon size={15} /> : <Icon size={15} />}
                      </div>
                      <div className="model-asset-main">
                        <div className="model-asset-head">
                          <strong>{group.title}</strong>
                          <span className={`model-asset-state ${ready ? 'is-ok' : ''}`}>
                            {groupStateLabel(state)}
                          </span>
                        </div>
                        <p className="model-group-desc">{group.description}</p>
                        <div className="model-asset-meta">
                          <span>
                            {formatBytes(bytesDone)} / {formatBytes(bytesExpected)}
                          </span>
                        </div>
                        {active || groupProgress > 0 ? (
                          <div
                            className="model-progress-track"
                            role="progressbar"
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={groupProgress}
                            aria-label={`${group.title} download progress`}
                          >
                            <span style={{ width: `${Math.max(2, groupProgress)}%` }} />
                          </div>
                        ) : null}
                        {groupError ? (
                          <p className="model-asset-error" role="alert">
                            <AlertIcon size={13} />
                            {groupError.message}
                          </p>
                        ) : null}
                      </div>
                      <div className="model-asset-actions">
                        {active && state === 'downloading' && onCancel ? (
                          <button
                            type="button"
                            className="button button-quiet button-small"
                            onClick={onCancel}
                          >
                            Cancel
                          </button>
                        ) : null}
                        {!ready && !active ? (
                          <button
                            type="button"
                            className="button button-quiet button-small"
                            onClick={() => downloadGroup(group.parts.map((part) => part.id))}
                            disabled={blocked}
                          >
                            {state === 'paused'
                              ? 'Resume'
                              : state === 'error'
                                ? 'Try again'
                                : 'Download'}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>

              <details className="settings-disclosure">
                <summary>Already have the downloaded files on your computer?</summary>
                <div className="settings-disclosure-body">
                  <p className="settings-fineprint">
                    If you downloaded the files separately, choose the folder containing all three
                    files.
                  </p>
                  <button
                    type="button"
                    className="button button-quiet button-small"
                    onClick={() =>
                      run(async () => {
                        const result = await onImportFolder();
                        if (result && !result.canceled && !result.imported?.length) {
                          setActionError(
                            'We couldn’t find the right files in that folder. Choose the folder holding the downloaded files.'
                          );
                        } else if (result?.failed?.length) {
                          setActionError(
                            'Some files didn’t match, or couldn’t be copied over. Check the folder and try again.'
                          );
                        }
                      })
                    }
                    disabled={modelBusy}
                  >
                    Import from a folder
                  </button>
                </div>
              </details>

              <p className="model-setup-skip-note">
                You can skip this anytime and keep writing, searching, and backing up your journal
                offline.
              </p>
            </>
          )}

          {actionError ? (
            <p className="reflection-answer-error" role="alert">
              <AlertIcon size={14} />
              {actionError}
            </p>
          ) : null}
        </div>

        <footer className="modal-foot model-setup-foot">
          <span className="modal-foot-note">
            <LockIcon size={12} />
            Downloaded once. Checked on your computer.
          </span>
          <div className="model-setup-actions">
            {!allReady ? (
              <button
                type="button"
                className="button button-quiet"
                data-testid="model-setup-not-now"
                onClick={close}
              >
                {modelBusy ? 'Cancel download' : 'Not now'}
              </button>
            ) : null}
            <button
              ref={primaryRef}
              type="button"
              className="button button-primary"
              data-testid="model-setup-primary"
              onClick={handlePrimary}
              disabled={!allReady && (modelBusy || !missing.length)}
            >
              {primaryLabel}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
