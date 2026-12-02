'use strict';

const { textImageDataUrl } = require('./text-render');

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TEXT_CHARS = 4000;

class JevClientError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'JevClientError';
    this.code = code;
    this.details = details;
  }
}

function normalizeScore(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  return Math.max(0, Math.min(1, numeric));
}

/**
 * Read the probability that the candidate text matches the page image from a
 * System One response. The decision server answers one question, either as
 * `{ type: "noul", noul }` or as a two-option choice.
 */
function parseDecisionScore(payload) {
  const answers = payload && payload.answers;
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return null;
  const answer = Object.values(answers)[0];
  if (!answer || typeof answer !== 'object') return null;
  if (Object.prototype.hasOwnProperty.call(answer, 'noul')) {
    return normalizeScore(answer.noul);
  }
  const probabilities = answer.probabilities;
  if (probabilities && typeof probabilities === 'object') {
    if (Object.prototype.hasOwnProperty.call(probabilities, '1')) {
      return normalizeScore(probabilities['1']);
    }
    if (Object.prototype.hasOwnProperty.call(probabilities, 'true')) {
      return normalizeScore(probabilities.true);
    }
  }
  if (answer.type === 'choice' && typeof answer.choice === 'string') {
    return answer.choice === '1' || answer.choice === 'true' ? 1 : 0;
  }
  return null;
}

function createJevClient({
  baseUrl = '',
  fetchImpl = globalThis.fetch,
  render = textImageDataUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  return {
    baseUrl,
    /**
     * Score one crop against one candidate reading. The page image must be a
     * PNG data URL; the rendered candidate is produced locally and never
     * touches the disk.
     */
    async score({ imageDataUrl, text, width, height } = {}) {
      if (!baseUrl) {
        throw new JevClientError(
          'JEV_UNAVAILABLE',
          'The second-check reader is not running.'
        );
      }
      if (
        typeof imageDataUrl !== 'string' ||
        !imageDataUrl.startsWith('data:image/')
      ) {
        throw new JevClientError('INVALID_IMAGE', 'A crop of the page is required.');
      }
      const candidate = Array.from(String(text == null ? '' : text))
        .slice(0, MAX_TEXT_CHARS)
        .join('')
        .trim();
      if (!candidate) {
        throw new JevClientError('INVALID_TEXT', 'A reading is required to check it.');
      }
      let rendered = '';
      try {
        rendered = render({ text: candidate, width, height });
      } catch (error) {
        throw new JevClientError(
          'JEV_RENDER_FAILED',
          'The reading could not be prepared for checking.',
          error && error.message
        );
      }

      const body = {
        state: candidate,
        images: [imageDataUrl, rendered],
        questions: { match: { type: 'noul' } }
      };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.max(1000, timeoutMs));
      timer.unref?.();
      try {
        const response = await fetchImpl(`${baseUrl}/v1/systemone`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal
        });
        if (!response || !response.ok) {
          throw new JevClientError(
            'JEV_FAILED',
            'The second-check reader could not check this line.',
            response ? `HTTP ${response.status}` : 'no response'
          );
        }
        const payload = await response.json();
        const score = parseDecisionScore(payload);
        if (score === null) {
          throw new JevClientError(
            'JEV_FAILED',
            'The second-check reader gave no usable answer.',
            JSON.stringify(payload).slice(0, 300)
          );
        }
        return { score, source: 'jev', raw: payload };
      } catch (error) {
        if (error instanceof JevClientError) throw error;
        if (controller.signal.aborted) {
          throw new JevClientError(
            'JEV_TIMEOUT',
            'The second-check reader took too long on this line.'
          );
        }
        throw new JevClientError(
          'JEV_FAILED',
          'The second-check reader could not check this line.',
          error && error.message
        );
      } finally {
        clearTimeout(timer);
      }
    }
  };
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  MAX_TEXT_CHARS,
  JevClientError,
  normalizeScore,
  parseDecisionScore,
  createJevClient
};
