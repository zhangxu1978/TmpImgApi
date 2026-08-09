import { Provider } from './provider.js';
import config from '../config.js';

/**
 * MiniMax 开放平台 文件管理 API（两步式获取 URL）：
 *   1) POST https://api.minimaxi.com/v1/files/upload
 *      Headers: Authorization: Bearer <API_KEY>
 *      Body   : multipart/form-data 字段 purpose=video_generation_input + file
 *      Resp   : { file: { file_id, ... }, base_resp: { status_code, status_msg } }
 *   2) GET https://api.minimaxi.com/v1/files/retrieve?file_id=<id>
 *      Headers: Authorization: Bearer <API_KEY>
 *      Resp   : { file: { file_id, ..., download_url }, base_resp: {...} }
 *
 * 直链 = file.download_url，有效期 7 天。
 */
export class MiniMaxProvider extends Provider {
  constructor() {
    super('MiniMax', 'minimax');
  }

  async upload({ buffer, fileName, contentType }) {
    const cfg = config.minimax || {};
    const apiKey = cfg.apiKey;
    if (!apiKey) {
      throw new Error('Missing minimax.apiKey in config');
    }
    const auth = { Authorization: `Bearer ${apiKey}` };

    // ---- 1) 上传 ----
    const blob = new Blob([buffer], { type: contentType || 'image/jpeg' });
    const form = new FormData();
    form.append('purpose', 'video_generation_input');
    form.append('file', blob, fileName || 'image.jpg');

    const upRes = await this._fetch('https://api.minimaxi.com/v1/files/upload', {
      method: 'POST',
      body: form,
      headers: auth,
    });
    if (!upRes.ok) {
      const text = await upRes.text().catch(() => '');
      throw new Error(`upload HTTP ${upRes.status}: ${text.slice(0, 200)}`);
    }
    const upJson = await upRes.json().catch(() => null);
    if (upJson?.base_resp?.status_code && upJson.base_resp.status_code !== 0) {
      throw new Error(`upload status ${upJson.base_resp.status_code}: ${upJson.base_resp.status_msg || 'error'}`);
    }
    const fileId = upJson?.file?.file_id;
    if (fileId === undefined || fileId === null) {
      throw new Error('upload response missing file_id');
    }

    // ---- 2) 检索 ----
    const rtRes = await this._fetch(
      `https://api.minimaxi.com/v1/files/retrieve?file_id=${encodeURIComponent(fileId)}`,
      { method: 'GET', headers: auth }
    );
    if (!rtRes.ok) {
      const text = await rtRes.text().catch(() => '');
      throw new Error(`retrieve HTTP ${rtRes.status}: ${text.slice(0, 200)}`);
    }
    const rtJson = await rtRes.json().catch(() => null);
    if (rtJson?.base_resp?.status_code && rtJson.base_resp.status_code !== 0) {
      throw new Error(`retrieve status ${rtJson.base_resp.status_code}: ${rtJson.base_resp.status_msg || 'error'}`);
    }
    const url = rtJson?.file?.download_url;
    if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
      console.error('[minimax] retrieve response missing download_url. file_id =', fileId);
      console.error('[minimax] retrieve response JSON =', JSON.stringify(rtJson, null, 2));
      throw new Error('retrieve response missing download_url');
    }

    return { url, provider: this.name, expiresIn: 7 * 24 * 3600 };
  }
}