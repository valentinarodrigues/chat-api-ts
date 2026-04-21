#!/usr/bin/env ts-node
/**
 * Generate lambda/config/catalog.yaml by scanning GitHub repos owned by your org
 * that contain the word 'product' in their name and have an api-specification.yml.
 *
 * Features:
 *   - Merges with existing catalog.yaml — preserves manually set product_page_url values
 *   - Extracts name, description, version, base_url, tags, and endpoint summaries from the spec
 *   - Preserves manually added entries not found in the current scan
 *
 * Usage:
 *   export GITHUB_TOKEN=<your-pat>
 *   export GITHUB_ORG=<your-org>
 *   npx ts-node scripts/generate-catalog.ts
 *   npx ts-node scripts/generate-catalog.ts --org your-org
 */

import axios from 'axios';
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';

const GITHUB_API = 'https://api.github.com';
const SPEC_FILENAME = 'api-specification.yml';
const CATALOG_PATH = path.join(__dirname, '..', 'lambda', 'config', 'catalog.yaml');

interface Repo { name: string; description?: string; }
interface ApiEntry {
  id: string; name: string; description: string;
  product_page_url: string; github_path: string;
  base_url: string; tags: string[]; version: string;
  endpoints: { method: string; path: string; summary: string; tags: string[] }[];
}

function githubHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function resolveOwner(token: string, org: string): Promise<string> {
  if (org) return org;
  const { data } = await axios.get(`${GITHUB_API}/user`, { headers: githubHeaders(token) });
  return data.login as string;
}

async function listProductRepos(token: string, owner: string): Promise<Repo[]> {
  const hdrs = githubHeaders(token);
  const repos: Repo[] = [];
  let page = 1;

  while (true) {
    let url = `${GITHUB_API}/orgs/${owner}/repos`;
    let resp = await axios.get(url, { headers: hdrs, params: { per_page: 100, page, type: 'all' }, validateStatus: () => true });

    if (resp.status === 404) {
      resp = await axios.get(`${GITHUB_API}/users/${owner}/repos`, { headers: hdrs, params: { per_page: 100, page } });
    }

    const batch: Repo[] = resp.data;
    if (!batch.length) break;
    repos.push(...batch.filter(r => r.name.toLowerCase().includes('product')));
    if (batch.length < 100) break;
    page++;
  }
  return repos;
}

async function fetchSpec(token: string, owner: string, repoName: string): Promise<object | null> {
  const resp = await axios.get(
    `${GITHUB_API}/repos/${owner}/${repoName}/contents/${SPEC_FILENAME}`,
    { headers: githubHeaders(token), validateStatus: () => true },
  );
  if (resp.status === 404) return null;
  const content = Buffer.from(resp.data.content, 'base64').toString('utf-8');
  return yaml.load(content) as object;
}

function extractTags(spec: any): string[] {
  const tags = new Set<string>();
  for (const t of spec.tags ?? []) tags.add(String(t.name ?? '').toLowerCase());
  for (const t of spec.info?.['x-tags'] ?? []) tags.add(String(t).toLowerCase());
  for (const pathItem of Object.values(spec.paths ?? {}) as any[]) {
    for (const op of Object.values(pathItem)) {
      if (op && typeof op === 'object') {
        for (const t of (op as any).tags ?? []) tags.add(String(t).toLowerCase());
      }
    }
  }
  return [...tags].filter(Boolean).sort();
}

function extractEndpoints(spec: any) {
  const methods = new Set(['get', 'post', 'put', 'patch', 'delete']);
  const eps: { method: string; path: string; summary: string; tags: string[] }[] = [];
  for (const [p, pathItem] of Object.entries(spec.paths ?? {}) as [string, any][]) {
    for (const [method, op] of Object.entries(pathItem)) {
      if (!methods.has(method) || !op || typeof op !== 'object') continue;
      eps.push({ method: method.toUpperCase(), path: p, summary: (op as any).summary ?? '', tags: (op as any).tags ?? [] });
    }
  }
  return eps;
}

function buildEntry(owner: string, repo: Repo, spec: any, existingUrl?: string): ApiEntry {
  const info = spec.info ?? {};
  const servers: any[] = spec.servers ?? [];
  const base_url: string = servers[0]?.url ?? '';
  const cleanUrl = existingUrl && !existingUrl.startsWith('TODO:') ? existingUrl : undefined;

  return {
    id: repo.name,
    name: info.title ?? repo.name,
    description: info.description ?? repo.description ?? '',
    product_page_url: cleanUrl ?? `TODO: https://internal.co/products/${repo.name}`,
    github_path: `${owner}/${repo.name}/${SPEC_FILENAME}`,
    base_url,
    tags: extractTags(spec),
    version: info.version ?? '1.0.0',
    endpoints: extractEndpoints(spec),
  };
}

function loadExisting(): { apis?: ApiEntry[] } {
  if (fs.existsSync(CATALOG_PATH)) {
    return (yaml.load(fs.readFileSync(CATALOG_PATH, 'utf-8')) as any) ?? {};
  }
  return {};
}

async function main() {
  const args = process.argv.slice(2);
  const orgFlag = args.indexOf('--org');
  const orgArg = orgFlag !== -1 ? args[orgFlag + 1] : '';

  const token = process.env.GITHUB_TOKEN ?? '';
  if (!token) { console.error('Error: GITHUB_TOKEN env var is required'); process.exit(1); }

  const owner = await resolveOwner(token, orgArg || process.env.GITHUB_ORG || '');
  console.log(`Scanning repos for '${owner}' containing 'product'...`);

  const repos = await listProductRepos(token, owner);
  console.log(`Found ${repos.length} repos: ${repos.map(r => r.name).join(', ')}\n`);

  const existing = loadExisting();
  const existingById = Object.fromEntries((existing.apis ?? []).map(e => [e.id, e]));

  const scanned: ApiEntry[] = [];
  for (const repo of repos) {
    process.stdout.write(`  ${owner}/${repo.name} — fetching ${SPEC_FILENAME}... `);
    const spec = await fetchSpec(token, owner, repo.name);
    if (!spec) { console.log('not found, skipping'); continue; }
    console.log('ok');
    scanned.push(buildEntry(owner, repo, spec, existingById[repo.name]?.product_page_url));
  }

  // Preserve manually added entries not found in this scan
  const scannedIds = new Set(scanned.map(e => e.id));
  for (const entry of existing.apis ?? []) {
    if (!scannedIds.has(entry.id)) {
      console.log(`  Preserving manually added entry: ${entry.id}`);
      scanned.push(entry);
    }
  }

  const catalog = { apis: scanned.sort((a, b) => a.id.localeCompare(b.id)) };
  fs.mkdirSync(path.dirname(CATALOG_PATH), { recursive: true });
  fs.writeFileSync(CATALOG_PATH, yaml.dump(catalog, { sortKeys: false }));

  const todoCount = scanned.filter(e => String(e.product_page_url).startsWith('TODO:')).length;
  console.log(`\nWrote ${CATALOG_PATH} — ${scanned.length} APIs indexed`);
  if (todoCount) console.log(`  ${todoCount} entries still need a product_page_url set manually`);
}

main().catch(err => { console.error(err); process.exit(1); });
