'use strict';

// User-facing main-process copy. These strings can reach the interface
// directly, so keep product-internal terms (GGUF, Hugging Face, OCR, weights,
// checksums, runtimes) out of them. Writers should read plain sentences, while
// the technical detail stays in `details` fields and the logs.

const MODEL_LABELS = Object.freeze({
  companion: 'Writing companion',
  photoReader: 'Photo & handwriting reader',
  photoReaderSupport: 'Photo reader visual data',
  photoReaderVision: 'Extra handwriting clarity',
  verificationReader: 'Extra accuracy checker',
  verificationReaderSupport: 'Accuracy checker visual data'
});

const model = Object.freeze({
  labels: MODEL_LABELS,
  dialog: Object.freeze({
    importFileTitle: 'Choose a feature file',
    importFileButton: 'Use this file',
    importFileFilter: 'Feature file',
    importFolderTitle: 'Choose the folder with your downloaded files',
    importFolderButton: 'Use this folder'
  }),
  errors: Object.freeze({
    genericDownload: 'The download could not finish.',
    shuttingDown: 'Setup is closing.',
    busy: 'Another download is already running. Wait for it to finish and try again.',
    missingPart: 'The downloaded file went missing before it could be checked. Try again.',
    wrongSize: 'The downloaded file was the wrong size, so it was removed. Try again.',
    damaged: 'The downloaded file was damaged, so it was removed. Try again.',
    cancelled: 'The download was cancelled.',
    connection: 'The download could not finish. Check your internet connection and try again.',
    http: (status) => `The download stopped with an error (${status}). Try again.`,
    insecure: 'The download was sent to an unsecured address, so it was stopped.',
    noData: 'The download returned no data. Try again.',
    disk: 'The file could not be saved. Check free space and folder permissions.',
    tooLarge: 'The downloaded file was larger than expected. Try again.',
    incomplete: 'The download ended before it finished. Try again.',
    unknownAsset: 'That file is not part of Lichen Journal.',
    importChoose: 'Choose a file to add.',
    importOpen: 'That file could not be opened. Choose it again.',
    importWrong:
      'That file is not the one Lichen Journal needs. Choose the right file and try again.',
    createFolder:
      'Lichen Journal could not create its folder. Check free space and permissions.',
    clearFailed:
      'Some files could not be removed. Close any app using them and try again.'
  })
});

const companion = Object.freeze({
  errors: Object.freeze({
    missing:
      'The writing companion is not installed yet. Download it in Settings, or keep writing offline.',
    loadFailed:
      'The writing companion could not start. Its files may be missing, or your computer may need more free memory.'
  })
});

const photoReader = Object.freeze({
  errors: Object.freeze({
    runtimeMissing:
      'The photo reader is missing from this installation. Reinstall Lichen Journal.',
    notInstalled:
      'The photo reader is not installed yet. Download it in Settings, then try again.',
    runtimeStart:
      'The photo reader could not start. Try again, or reinstall Lichen Journal if it keeps happening.',
    readFailed: 'Could not read words from this photo. Try a clearer or better-lit photo.'
  }),
  progress: Object.freeze({
    reading: 'Reading the page',
    checking: 'Checking each line',
    repairing: 'Re-checking a faint line',
    escalating: 'Looking closer at unclear writing',
    finishing: 'Finishing up'
  }),
  notes: Object.freeze({
    validationMissing:
      'Extra accuracy checking is not installed, so this page was read once. You can add it anytime in Settings.',
    validationUnavailable:
      'Extra accuracy checking could not start, so this page was read once.',
    visionMissing:
      'Unclear lines were left for you to review because extra handwriting clarity is not installed.'
  })
});

module.exports = { model, companion, photoReader };
