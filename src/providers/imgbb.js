import { Provider, fetchWithTimeout, extractUrl } from './provider.js';
import config from '../config.js';

export class ImgBBProvider extends Provider {
  constructor() {
    super('ImgBB');
  }

  async upload({ buffer, fileName, contentType }) {
    const apiKey = config.imgbb.apiKey;
    const expiration = config.imgbb.expiration;
    const url = `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}&expiration=${encodeURIComponent(expiration)}`;

    const blob = new Blob([buffer], { type: contentType || 'image/jpeg' });
    const form = new FormData();
    form.append('image', blob, fileName || 'image.jpg');

    const res = await fetchWithTimeout(url, {
      method: 'POST',
      body: form,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    }

    const json = await res.json();
    const direct = json && json.data && json.data.url;
    const outUrl = direct || extractUrl(json);
    if (!outUrl) {
      throw new Error('Could not extract URL from response');
    }
    return { url: outUrl, provider: this.name, expiresIn: expiration ?? null };
  }
}
