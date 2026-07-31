import { Provider, fetchWithTimeout } from './provider.js';

/**
 * FileBin provider — uploads a file to filebin.net and returns the direct link.
 *
 * API (no auth, no key):
 *   POST https://filebin.net/{bin}/{filename}
 *   Body: raw file bytes
 *   Headers: Content-Type: <contentType>
 *   Response: 201 Created, JSON with bin metadata
 *
 * The direct URL is https://filebin.net/{bin}/{filename}
 * (It 302-redirects to a short-lived signed S3 URL, which browsers follow automatically.)
 *
 * bin is a random per-upload identifier generated client-side.
 */
export class FileBinProvider extends Provider {
  constructor() {
    super('FileBin');
  }

  async upload({ buffer, fileName, contentType }) {
    const bin = 'b' + Date.now();
    const safeName = (fileName || 'image').replace(/[^a-zA-Z0-9._-]/g, '_');
    const uploadUrl = `https://filebin.net/${bin}/${encodeURIComponent(safeName)}`;

    const res = await fetchWithTimeout(uploadUrl, {
      method: 'POST',
      body: buffer,
      headers: {
        'Content-Type': contentType || 'image/jpeg',
        'Content-Length': String(buffer.length),
      },
    });

    if (!res.ok && res.status !== 201) {
      const text = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    }

    // Consume the JSON body (we don't strictly need it; the direct URL is derived from bin+name)
    await res.text().catch(() => {});

    const directUrl = `https://filebin.net/${bin}/${encodeURIComponent(safeName)}`;
    return { url: directUrl, provider: this.name, expiresIn: null };
  }
}
