import { Provider, fetchWithTimeout } from './provider.js';

/**
 * tmpfiles.org provider — anonymous upload, no API key required.
 *
 * API:
 *   POST https://tmpfiles.org/api/v1/upload
 *   Body: multipart/form-data, field "file"
 *   Response: { data: { url: "https://tmpfiles.org/xxxxx/yyyy.png" } }
 *
 * The plain URL returns a viewer page; convert it to a direct download
 * link by replacing "tmpfiles.org/" with "tmpfiles.org/dl/".
 */
export class TmpFilesProvider extends Provider {
  constructor() {
    super('TmpFiles');
  }

  async upload({ buffer, fileName, contentType }) {
    const blob = new Blob([buffer], { type: contentType || 'image/jpeg' });
    const form = new FormData();
    form.append('file', blob, fileName || 'image.jpg');

    const res = await fetchWithTimeout('https://tmpfiles.org/api/v1/upload', {
      method: 'POST',
      body: form,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    }

    const json = await res.json().catch(() => null);
    const rawUrl = json?.data?.url || json?.url;
    if (!rawUrl || typeof rawUrl !== 'string') {
      throw new Error('Could not extract URL from response');
    }

    // Convert viewer URL to direct download URL
    const directUrl = rawUrl.replace(
      /^https?:\/\/tmpfiles\.org\//i,
      'https://tmpfiles.org/dl/'
    );

    return { url: directUrl, provider: this.name, expiresIn: null };
  }
}
