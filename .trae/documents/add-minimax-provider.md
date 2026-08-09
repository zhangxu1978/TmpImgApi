# 计划：新增 MiniMax 图床（两步获取 URL）

## 1. 任务摘要

为项目新增一个图床：`MiniMax`（域名 `api.minimaxi.com`）。
它需要两步：

1. 上传文件 → `POST /v1/files/upload`（multipart/form-data，字段 `purpose` + `file`）→ 返回 `file_id`
2. 检索文件 → `GET /v1/files/retrieve?file_id=...` → 返回 `file.download_url`

并将该图床放到默认排序的**第二位**。

最终默认 providers 顺序：

```
["imgbb", "minimax", "imgur", "tmpfiles", "filebin"]
```

## 2. 现状分析（基于代码探索）

项目结构：

* [server.js](file:///d:/work/work/git/pm/TmpImgApi/server.js) — 启动 HTTP 服务，转发到 coordinator。

* [src/coordinator.js](file:///d:/work/work/git/pm/TmpImgApi/src/coordinator.js) — 注册/调度 providers，按 `config.providers` 顺序回退。

* [src/config.js](file:///d:/work/work/git/pm/TmpImgApi/src/config.js) — 读取 `config.json`，含 providers 默认数组与 ImgBB/Imgur 兜底默认。

* [config.json](file:///d:/work/work/git/pm/TmpImgApi/config.json) — 用户可编辑的 providers 数组：`["imgbb","imgur","tmpfiles","filebin"]`。

* 现有四个 provider（参考实现）：

  * [src/providers/imgbb.js](file:///d:/work/work/git/pm/TmpImgApi/src/providers/imgbb.js)

  * [src/providers/imgur.js](file:///d:/work/work/git/pm/TmpImgApi/src/providers/imgur.js)

  * [src/providers/tmpfiles.js](file:///d:/work/work/git/pm/TmpImgApi/src/providers/tmpfiles.js)

  * [src/providers/filebin.js](file:///d:/work/work/git/pm/TmpImgApi/src/providers/filebin.js)

* 抽象基类在 [src/providers/provider.js](file:///d:/work/work/git/pm/TmpImgApi/src/providers/provider.js)，提供 `fetchWithTimeout` + `extractUrl`。

* [public/index.html](file:///d:/work/work/git/pm/TmpImgApi/public/index.html) UI 表格行由 `/healthz` 返回的 `providers` 数组动态渲染，无需改动。

约定：每个 provider 都继承 `Provider`，构造时 `super('Name')`，实现 `async upload({ buffer, fileName, contentType })`，返回 `{ url, provider, expiresIn }`。

MiniMax 与现有 provider 的关键差异：

* 需要 `Authorization: Bearer <API_KEY>`（来自配置）。

* 需要选一个 `purpose`；当前是图床场景，文件都是图片 → 使用 `video_generation_input` 在 OpenAPI 列表里是接受 jpg/png/webp（≤30MB），最契合。但 `voice_clone/prompt_audio` 仅音频，`t2a_async_input` 仅文本/zip，`video_understanding` 仅视频。因此本场景唯一合法取值是 **`video_generation_input`**。

* 上传响应给的是 `file_id`，**没有 URL**；必须再发一次 retrieve 调用，从 `file.download_url` 拿直链。

* 该 URL 7 天有效 → `expiresIn = 7 * 24 * 3600 = 604800`。

## 3. 变更方案

### 3.1 新增 provider 文件

新增 [src/providers/minimax.js](file:///d:/work/work/git/pm/TmpImgApi/src/providers/minimax.js)：

```js
import { Provider, fetchWithTimeout } from './provider.js';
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
    super('MiniMax');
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

    const upRes = await fetchWithTimeout('https://api.minimaxi.com/v1/files/upload', {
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
    const rtRes = await fetchWithTimeout(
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
      throw new Error('retrieve response missing download_url');
    }

    return { url, provider: this.name, expiresIn: 7 * 24 * 3600 };
  }
}
```

要点：

* `purpose` 固定 `video_generation_input`（图片唯一合法枚举）。

* 上传响应字段层级是 `file.file_id`（注意文档示例里 `file_id` 字段类型为 integer，需按字符串/数字均可的形式透传，encodeURIComponent 会处理）。

* 检索响应字段层级是 `file.download_url`（见 `d:\work\work\git\pm\TmpImgApi\上传minimax,.txt` 第 248 行示例）。

* `expiresIn` 填 7 天（604800 秒），UI 已支持换算成「天」。

* 失败时抛出 Error，coordinator 会自动回退到下一个 provider。

### 3.2 在 coordinator 注册 factory

修改 [src/coordinator.js](file:///d:/work/work/git/pm/TmpImgApi/src/coordinator.js)：

* 顶部新增 `import { MiniMaxProvider } from './providers/minimax.js';`

* `PROVIDER_FACTORIES` 增加 `minimax: () => new MiniMaxProvider(),`

### 3.3 更新默认排序

* 修改 [config.json](file:///d:/work/work/git/pm/TmpImgApi/config.json)：

  * 将 `providers` 改为 `["imgbb", "minimax", "imgur", "tmpfiles", "filebin"]`

  * 新增 `minimax: { "apiKey": "" }` 占位段，用户在「账户管理 → 接口密钥」拿到 key 后填入。

* 修改 [src/config.js](file:///d:/work/work/git/pm/TmpImgApi/src/config.js)：

  * 把 defaults 兜底 `['imgbb', 'imgur', 'tmpfiles', 'filebin']` 改为 `['imgbb', 'minimax', 'imgur', 'tmpfiles', 'filebin']`。

  * 增加 `config.minimax = config.minimax || {};` 的兜底段（不要写入默认值，避免上传到仓库的硬编码 key 泄漏风险，但保证字段存在以便代码访问）。

## 4. 不需要改动的地方

* [server.js](file:///d:/work/work/git/pm/TmpImgApi/server.js)：纯代理 + 静态文件，与 provider 列表无关。

* [public/index.html](file:///d:/work/work/git/pm/TmpImgApi/public/index.html)：表格行由 `/healthz` 返回的 `providers` 动态生成（见 `renderInitialRows(providerNames)`）。MiniMax 行会自动出现并参与逐个测试。

## 5. 假设与决策

* **purpose 取值**：`video_generation_input`。这是 OpenAPI 枚举里**唯一**接受 jpg/png/webp 的选项，与本项目图片上传场景完全契合，且文档明确说「在生成请求 content 的 url 字段以 mm\_file://{file\_id} 形式引用」——本 provider 不需要把它包装成 `mm_file://`，而是直接拿 `download_url` 当最终 URL。

* **有效期**：按文档「最长保存时间为 7 天」固定填 604800。

* **API Key 留空**：不写死默认 key，由用户在 `config.json` 的 `minimax.apiKey` 字段填入。如果 key 缺失，provider 直接抛错，coordinator 会自动回退到下一家，UI 上会显示一行「❌ Missing minimax.apiKey in config」。

* **位置**：严格放在第二位（按当前 4 项的中间夹入）。

* **不在 UI 增加提示**：保持现有 UI 不变，符合「只新增一个 provider」的范围要求。

## 6. 验证步骤

1. **静态检查**：在 `d:\work\work\git\pm\TmpImgApi` 目录执行 `node --check server.js` 与对新增文件做语法 sanity（仅 `node --check`）。
2. **启动服务**：`npm start`，确认控制台输出 `providers: ImgBB, MiniMax, Imgur, TmpFiles, FileBin`。
3. **健康检查**：浏览器/curl 打开 `http://localhost:3091/healthz`，返回数组应为 `["ImgBB","MiniMax","Imgur","TmpFiles","FileBin"]`（与 coordinator 注册顺序一致）。
4. **UI 测试**：打开 `http://localhost:3091/`，选择 `test.png`，点击「开始连通性测试」，表格应出现 5 行；MiniMax 行在没有 key 的情况下应展示 `❌ Missing minimax.apiKey in config`，并能「单个重试」。
5. **完整回路**：在 `config.json` 填入真实 `minimax.apiKey` 后，再次测试，预期：

   * MiniMax 行显示 `✅ 连通`，`URL` 形如 `https://...`（来自 `file.download_url`）；

   * 表格中「预览」列能加载到该 URL；

   * 顶部「代理」与「图床」计数同步刷新。
6. **回退验证**：临时把 key 改成错值，验证 MiniMax 失败后 coordinator 能回退到 Imgur/TmpFiles/FileBin，`POST /upload` 仍能拿到 URL。

