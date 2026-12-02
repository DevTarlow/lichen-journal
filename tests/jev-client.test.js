import { describe, expect, it } from 'vitest';
import {
  JevClientError,
  createJevClient,
  normalizeScore,
  parseDecisionScore
} from '../src/main/jev-client.js';

const IMAGE = 'data:image/png;base64,AAAA';

function response(payload, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    json: async () => payload
  };
}

describe('decision response parsing', () => {
  it('reads a noul answer as the consistent probability', () => {
    expect(
      parseDecisionScore({ answers: { match: { type: 'noul', noul: 0.99 } } })
    ).toBe(0.99);
  });

  it('reads a two-option choice answer', () => {
    expect(
      parseDecisionScore({
        answers: {
          match: { type: 'choice', choice: '1', probabilities: { 0: 0.1, 1: 0.9 } }
        }
      })
    ).toBe(0.9);
    expect(
      parseDecisionScore({ answers: { match: { type: 'choice', choice: '0' } } })
    ).toBe(0);
  });

  it('returns null for an unusable payload', () => {
    expect(parseDecisionScore(null)).toBeNull();
    expect(parseDecisionScore({})).toBeNull();
    expect(parseDecisionScore({ answers: {} })).toBeNull();
    expect(parseDecisionScore({ answers: { match: { noul: 'soon' } } })).toBeNull();
  });

  it('clamps or rejects out-of-range scores', () => {
    expect(normalizeScore(1.4)).toBe(1);
    expect(normalizeScore(0)).toBe(0);
    expect(normalizeScore(-0.2)).toBeNull();
    expect(normalizeScore(Number.NaN)).toBeNull();
  });
});

describe('decision client', () => {
  it('sends the original crop and the rendered reading as the two images', async () => {
    let request = null;
    const client = createJevClient({
      baseUrl: 'http://127.0.0.1:1234',
      fetchImpl: async (url, options) => {
        request = { url, options };
        return response({ answers: { match: { type: 'noul', noul: 0.91 } } });
      },
      render: ({ text }) => `data:image/png;base64,${Buffer.from(text).toString('base64')}`
    });

    const result = await client.score({
      imageDataUrl: IMAGE,
      text: 'The river after rain.',
      width: 900,
      height: 40
    });

    expect(result.score).toBe(0.91);
    expect(result.source).toBe('jev');
    expect(request.url).toBe('http://127.0.0.1:1234/v1/systemone');
    const body = JSON.parse(request.options.body);
    expect(body.state).toBe('The river after rain.');
    expect(body.images).toHaveLength(2);
    expect(body.images[0]).toBe(IMAGE);
    expect(body.images[1]).toContain('data:image/png;base64,');
    expect(body.questions.match).toEqual({ type: 'noul' });
    expect(request.options.signal).toBeInstanceOf(AbortSignal);
  });

  it('refuses to run without a server, a crop, or a reading', async () => {
    const noServer = createJevClient({ baseUrl: '', fetchImpl: async () => response({}) });
    await expect(
      noServer.score({ imageDataUrl: IMAGE, text: 'x' })
    ).rejects.toMatchObject({ code: 'JEV_UNAVAILABLE' });

    const client = createJevClient({
      baseUrl: 'http://127.0.0.1:1234',
      fetchImpl: async () => response({})
    });
    await expect(client.score({ imageDataUrl: '', text: 'x' })).rejects.toBeInstanceOf(
      JevClientError
    );
    await expect(
      client.score({ imageDataUrl: IMAGE, text: '   ' })
    ).rejects.toMatchObject({ code: 'INVALID_TEXT' });
  });

  it('reports a render failure as its own error', async () => {
    const client = createJevClient({
      baseUrl: 'http://127.0.0.1:1234',
      fetchImpl: async () => response({}),
      render: () => {
        throw new Error('nope');
      }
    });
    await expect(
      client.score({ imageDataUrl: IMAGE, text: 'hello' })
    ).rejects.toMatchObject({ code: 'JEV_RENDER_FAILED' });
  });

  it('maps a refused request to a plain failure', async () => {
    const client = createJevClient({
      baseUrl: 'http://127.0.0.1:1234',
      fetchImpl: async () => response({}, { ok: false, status: 400 })
    });
    await expect(
      client.score({ imageDataUrl: IMAGE, text: 'hello' })
    ).rejects.toMatchObject({ code: 'JEV_FAILED' });
  });

  it('aborts a slow request with a timeout error', async () => {
    const client = createJevClient({
      baseUrl: 'http://127.0.0.1:1234',
      timeoutMs: 5,
      fetchImpl: (_url, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        })
    });
    await expect(
      client.score({ imageDataUrl: IMAGE, text: 'hello' })
    ).rejects.toMatchObject({ code: 'JEV_TIMEOUT' });
  });

  it('rejects an answer it cannot read', async () => {
    const client = createJevClient({
      baseUrl: 'http://127.0.0.1:1234',
      fetchImpl: async () => response({ answers: { match: { type: 'noul' } } })
    });
    await expect(
      client.score({ imageDataUrl: IMAGE, text: 'hello' })
    ).rejects.toMatchObject({ code: 'JEV_FAILED' });
  });
});
