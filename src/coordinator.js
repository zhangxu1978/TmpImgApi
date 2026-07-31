import config from './config.js';
import { ImgBBProvider } from './providers/imgbb.js';
import { FileBinProvider } from './providers/filebin.js';
import { ImgurProvider } from './providers/imgur.js';
import { TmpFilesProvider } from './providers/tmpfiles.js';

const PROVIDER_FACTORIES = {
  imgbb: () => new ImgBBProvider(),
  filebin: () => new FileBinProvider(),
  imgur: () => new ImgurProvider(),
  tmpfiles: () => new TmpFilesProvider(),
};

function buildProviders(names) {
  const list = [];
  for (const name of names) {
    const factory = PROVIDER_FACTORIES[name];
    if (factory) {
      list.push(factory());
    } else {
      console.warn(`[coordinator] Unknown provider "${name}", skipped.`);
    }
  }
  return list;
}

export class Coordinator {
  constructor(providers) {
    this.providers = providers || buildProviders(config.providers);
  }

  /**
   * @param {{buffer: Buffer, fileName: string, contentType: string}} input
   * @returns {Promise<{ok: true, result}|{ok: false, errors: Array}>}
   */
  async upload(input) {
    const errors = [];
    for (const provider of this.providers) {
      try {
        const result = await provider.upload(input);
        if (result && result.url) {
          return { ok: true, result };
        }
        errors.push({ provider: provider.name, error: 'No URL returned' });
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        errors.push({ provider: provider.name, error: msg });
        console.error(`[coordinator] ${provider.name} failed: ${msg}`);
      }
    }
    return { ok: false, errors };
  }

  /**
   * Run all providers one by one and return a per-provider diagnosis.
   * Does NOT short-circuit. Useful for testing connectivity in UI.
   * @param {{buffer: Buffer, fileName: string, contentType: string}} input
   * @returns {Promise<Array<{provider: string, ok: boolean, url?: string, expiresIn?: number|null, error?: string, durationMs: number}>>}
   */
  async diagnose(input) {
    const out = [];
    for (const provider of this.providers) {
      const start = Date.now();
      try {
        const result = await provider.upload(input);
        const durationMs = Date.now() - start;
        if (result && result.url) {
          out.push({
            provider: provider.name,
            ok: true,
            url: result.url,
            expiresIn: result.expiresIn ?? null,
            durationMs,
          });
        } else {
          out.push({
            provider: provider.name,
            ok: false,
            error: 'No URL returned',
            durationMs,
          });
        }
      } catch (err) {
        const durationMs = Date.now() - start;
        const msg = err && err.message ? err.message : String(err);
        out.push({ provider: provider.name, ok: false, error: msg, durationMs });
        console.error(`[coordinator.diagnose] ${provider.name} failed: ${msg}`);
      }
    }
    return out;
  }
}

export function createCoordinator() {
  return new Coordinator(buildProviders(config.providers));
}
