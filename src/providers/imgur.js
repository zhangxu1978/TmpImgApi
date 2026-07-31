import { Provider, fetchWithTimeout, extractUrl } from './provider.js';
import config from '../config.js';

/**
 * Imgur provider — anonymous upload via Client-ID.
 *
 * API:
 *   POST https://api.imgur.com/3/image
 *   Headers: Authorization: Client-ID <clientId>
 *   Body: multipart/form-data, field "image"
 *   Response: { data: { id, link, deletehash, ... }, success, status }
 *
 * Register your own app at https://api.imgur.com/oauth2/addclient
 * (Authorization type: "OAuth 2 without callback").
 */
export class ImgurProvider extends Provider {
  constructor() {
    super('Imgur');
  }

  async upload({ buffer, fileName, contentType }) {
    const cfg = config.imgur || {};
    const clientId = cfg.clientId;
    if (!clientId) {
      throw new Error('Missing imgur.clientId in config');
    }

    const blob = new Blob([buffer], { type: contentType || 'image/jpeg' });
    const form = new FormData();
    form.append('image', blob, fileName || 'image.jpg');
    if (fileName) form.append('name', fileName);
    form.append('type', 'file');

    const res = await fetchWithTimeout('https://api.imgur.com/3/image', {
      method: 'POST',
      body: form,
      headers: { Authorization: `Client-ID ${clientId}` },
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    }

    const json = await res.json();
    const direct = json?.data?.link;
    const outUrl = direct || extractUrl(json);
    if (!outUrl) {
      throw new Error('Could not extract URL from response');
    }
    return { url: outUrl, provider: this.name, expiresIn: null };
  }
}
