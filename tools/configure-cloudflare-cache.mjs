// Adds one narrow Cloudflare cache rule for the Essays page and API.
// It makes Cloudflare respect the origin Cache-Control header for these two paths only.
// Requires a Cloudflare API token with Zone:Cache Rules:Edit and Zone:Rulesets:Read, or an OAuth login with the same scopes.
// Usage: CLOUDFLARE_API_TOKEN=... node tools/configure-cloudflare-cache.mjs [zone-id]
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const ZONE = process.argv[2] || process.env.CLOUDFLARE_ZONE_ID || '93189308ac2bca38ef81e257f3850254';
const DESCRIPTION = 'Essays page and API: respect origin Cache-Control';
const API = 'https://api.cloudflare.com/client/v4';

async function token() {
  if (process.env.CLOUDFLARE_API_TOKEN) return process.env.CLOUDFLARE_API_TOKEN;
  const config = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'xdg.config', '.wrangler', 'config', 'default.toml');
  try {
    const match = (await readFile(config, 'utf8')).match(/oauth_token\s*=\s*"([^"]+)"/);
    if (match) return match[1];
  } catch {}
  throw new Error('No Cloudflare token. Set CLOUDFLARE_API_TOKEN.');
}

const authorization = `Bearer ${await token()}`;
async function call(method, pathname, body) {
  const response = await fetch(API + pathname, {
    method,
    headers: {Authorization: authorization, 'Content-Type': 'application/json'},
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await response.json().catch(() => ({}));
  return {status: response.status, data};
}

const entryPath = `/zones/${ZONE}/rulesets/phases/http_request_cache_settings/entrypoint`;
const existing = await call('GET', entryPath);
if (existing.status === 403) {
  console.error('Cloudflare refused access (HTTP 403).');
  console.error('Grant the token Zone:Cache Rules:Edit and Zone:Rulesets:Read, then run this script again.');
  process.exit(1);
}
if (existing.status !== 200 && existing.status !== 404) {
  console.error('Could not read cache rules:', existing.status, JSON.stringify(existing.data.errors));
  process.exit(1);
}

const rule = {
  action: 'set_cache_settings',
  description: DESCRIPTION,
  enabled: true,
  expression: '(http.host eq "anthonyvresland.com" or http.host eq "www.anthonyvresland.com") and (http.request.uri.path eq "/essays" or http.request.uri.path eq "/essays/" or http.request.uri.path eq "/api/essays" or http.request.uri.path eq "/api/essays/")',
  action_parameters: {
    cache: true,
    edge_ttl: {mode: 'respect_origin'},
    browser_ttl: {mode: 'respect_origin'}
  }
};

const current = existing.status === 200 ? (existing.data.result?.rules || []) : [];
const index = current.findIndex(r => r.description === DESCRIPTION);
const rules = index === -1 ? [rule, ...current] : current.map((r, i) => i === index ? {...r, ...rule} : r);

const saved = await call('PUT', entryPath, {rules});
if (saved.status !== 200) {
  console.error('Could not save cache rule:', saved.status, JSON.stringify(saved.data.errors));
  process.exit(1);
}
console.log(index === -1 ? 'Added cache rule at first position.' : 'Updated existing cache rule.');
console.log(JSON.stringify(saved.data.result?.rules?.map(r => ({description: r.description, enabled: r.enabled, expression: r.expression, action_parameters: r.action_parameters})), null, 2));
