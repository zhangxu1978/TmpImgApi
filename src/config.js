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
  config.providers = ['imgbb', 'imgur', 'tmpfiles', 'filebin'];
}
config.imgbb = config.imgbb || {};
if (!config.imgbb.apiKey) config.imgbb.apiKey = 'b21e6410a420475c22315361a454707f';
if (config.imgbb.expiration === undefined) config.imgbb.expiration = 300;
config.imgur = config.imgur || {};
if (!config.imgur.clientId) config.imgur.clientId = '546c25a59c58ad7';
if (!config.port) config.port = 3091;

export default config;
