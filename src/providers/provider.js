// Unified provider interface / base class.
// Subclasses MUST set `name` and implement `async upload({ buffer, fileName, contentType })`
// returning { url, provider, expiresIn } on success, or throwing Error on failure.

export const DEFAULT_TIMEOUT_MS = 30000;

/**
 * Fetch with an AbortController-based timeout.
 * @param {string} url
 * @param {RequestInit} options
 * @param {number} timeoutMs
 * @returns {Promise<Response>}
 */
export async function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return res;
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error(`Request timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Try to extract a URL from a parsed JSON response, checking common field names.
 * Returns the URL string or null if none found.
 */
export function extractUrl(json) {
  if (!json || typeof json !== 'object') return null;
  const candidates = [
    json.url,
    json.link,
    json.data && json.data.url,
    json.data && json.data.link,
    json.file && json.file.url,
    json.file && json.file.link,
    json.image,
    json.result && json.result.url,
    json.result && json.result.link,
    json.response && (json.response.url || json.response.link),
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && /^https?:\/\//i.test(c)) {
      return c;
    }
  }
  return null;
}

export class Provider {
  constructor(name) {
    this.name = name;
  }

  /**
   * @param {{buffer: Buffer, fileName: string, contentType: string}} _input
   * @returns {Promise<{url: string, provider: string, expiresIn: number|null}>}
   */
  async upload(_input) {
    throw new Error(`${this.name}.upload() not implemented`);
  }
}
