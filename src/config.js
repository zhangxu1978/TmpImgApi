import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load config.json (project root is parent of src/)
const configPath = path.join(__dirname, '..', 'config.json');
const raw = fs.readFileSync(configPath, 'utf-8');
const config = JSON.parse(raw);

// Environment variable overrides
if (process.env.PORT) {
  const port = Number(process.env.PORT);
  if (!Number.isNaN(port)) {
    config.port = port;
  }
}

if (process.env.IMGBB_API_KEY) {
  config.imgbb = config.imgbb || {};
  config.imgbb.apiKey = process.env.IMGBB_API_KEY;
}

if (process.env.HTTP_PROXY || process.env.HTTPS_PROXY) {
  config.proxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
}

// Defaults safety
if (!config.providers || !Array.isArray(config.providers) || config.providers.length === 0) {
  config.providers = ['imgbb', 'minimax', 'imgur', 'tmpfiles', 'filebin'];
}
config.imgbb = config.imgbb || {};
if (!config.imgbb.apiKey) config.imgbb.apiKey = 'b21e6410a420475c22315361a454707f';
if (config.imgbb.expiration === undefined) config.imgbb.expiration = 300;
config.imgur = config.imgur || {};
if (!config.imgur.clientId) config.imgur.clientId = '546c25a59c58ad7';
config.minimax = config.minimax || {};
if (!config.port) config.port = 3091;

// Provider-level proxy overrides.
// Map keyed by lowercase provider id (imgbb, minimax, imgur, tmpfiles, filebin).
// Missing entries default to true (use proxy) to preserve current global-proxy behaviour.
config.providerProxyOverrides = config.providerProxyOverrides && typeof config.providerProxyOverrides === 'object'
  ? config.providerProxyOverrides
  : {};

// ID <-> display-name lookup (matches coordinator.js / index.html).
export const PROVIDER_ID_TO_NAME = {
  imgbb: 'ImgBB',
  minimax: 'MiniMax',
  imgur: 'Imgur',
  tmpfiles: 'TmpFiles',
  filebin: 'FileBin',
};
export const PROVIDER_NAME_TO_ID = Object.fromEntries(
  Object.entries(PROVIDER_ID_TO_NAME).map(([id, name]) => [name, id])
);

/**
 * Whether the given provider should use the global proxy.
 * @param {string} providerId
 * @returns {boolean}
 */
export function shouldUseProxy(providerId) {
  if (!config.proxy) return false; // no global proxy => always false
  const v = config.providerProxyOverrides[providerId];
  return v === undefined ? true : !!v;
}

/**
 * Persist provider-proxy overrides back to config.json.
 * Only the entries for known provider IDs are written; unknown keys are dropped.
 * @param {Record<string, boolean>} overrides
 */
export function saveProviderProxyOverrides(overrides) {
  const clean = {};
  for (const id of Object.keys(PROVIDER_ID_TO_NAME)) {
    if (overrides && Object.prototype.hasOwnProperty.call(overrides, id)) {
      clean[id] = !!overrides[id];
    }
  }
  config.providerProxyOverrides = clean;
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf-8');
  return clean;
}

export default config;