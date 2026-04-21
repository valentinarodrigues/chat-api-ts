import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';
import axios from 'axios';
import type { ChatCompletionTool } from 'openai/resources';
import { getSecret } from '../secrets';

const CATALOG_PATH = path.join(__dirname, '..', 'config', 'catalog.yaml');

interface Endpoint { method: string; path: string; summary: string; tags: string[]; }
interface ApiEntry {
  id: string; name: string; description: string;
  product_page_url: string; github_path: string;
  base_url: string; tags: string[]; version: string;
  endpoints: Endpoint[];
}

let _catalogCache: ApiEntry[] | null = null;

export function loadCatalog(): ApiEntry[] {
  if (!_catalogCache) {
    const raw = fs.readFileSync(CATALOG_PATH, 'utf-8');
    _catalogCache = ((yaml.load(raw) as any)?.apis ?? []) as ApiEntry[];
  }
  return _catalogCache;
}

function score(api: ApiEntry, query: string): number {
  const q = query.toLowerCase();
  let s = 0;
  if (api.name.toLowerCase().includes(q))        s += 4;
  if (api.description.toLowerCase().includes(q)) s += 2;
  for (const tag of api.tags) if (tag.includes(q)) s += 2;
  for (const ep of api.endpoints) if (ep.summary.toLowerCase().includes(q)) s += 1;
  return s;
}

function format(api: ApiEntry) {
  return {
    id: api.id, name: api.name, description: api.description,
    product_page_url: api.product_page_url, tags: api.tags,
    version: api.version, endpoints: api.endpoints,
  };
}

// ── Tool definitions ──────────────────────────────────────────────────────────

export const DISCOVER_APIS_TOOL: ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'discover_apis',
    description:
      'Search the internal API catalog for APIs matching a keyword, use case, or domain. ' +
      'Returns matched APIs with name, description, product page URL, and endpoint list. ' +
      'Use when the user asks what APIs exist, needs a specific capability, or wants to explore.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: "Keyword or use-case (e.g. 'weather', 'process a payment')" },
        tags:  { type: 'array', items: { type: 'string' }, description: "Optional tag filters (e.g. ['finance'])" },
      },
      required: ['query'],
    },
  },
};

export const BROWSE_TAGS_TOOL: ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'browse_api_tags',
    description: 'List all available API categories and tags. Use when the user wants to explore what domains exist.',
    parameters: { type: 'object', properties: {} },
  },
};

export const GET_API_SPEC_TOOL: ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'get_api_spec',
    description:
      'Fetch the full OpenAPI 3.0 spec for an API by its catalog ID. ' +
      'Use before drafting a request so you understand exact schemas, required fields, and endpoints.',
    parameters: {
      type: 'object',
      properties: {
        api_id: { type: 'string', description: "API catalog ID (e.g. 'weather-product')" },
      },
      required: ['api_id'],
    },
  },
};

// ── Tool implementations ───────────────────────────────────────────────────────

export function discover_apis(args: { query: string; tags?: string[] }) {
  let apis = loadCatalog();

  if (args.tags?.length) {
    const tl = args.tags.map(t => t.toLowerCase());
    apis = apis.filter(a => a.tags.some(t => tl.includes(t)));
  }

  const scored = apis.map(a => ({ a, s: score(a, args.query) })).sort((x, y) => y.s - x.s);
  const matched = scored.filter(x => x.s > 0);

  if (!matched.length) {
    return { message: `No exact matches for '${args.query}'. Showing full catalog.`, apis: apis.map(format) };
  }
  return { query: args.query, results: matched.map(x => format(x.a)) };
}

export function browse_api_tags() {
  const apis = loadCatalog();
  const counts: Record<string, number> = {};
  for (const api of apis) for (const tag of api.tags) counts[tag] = (counts[tag] ?? 0) + 1;
  return {
    total_apis: apis.length,
    tags: Object.entries(counts).sort((a, b) => b[1] - a[1]),
  };
}

export async function get_api_spec(args: { api_id: string }) {
  const apis = loadCatalog();
  const api = apis.find(a => a.id === args.api_id);
  if (!api) return { error: `API '${args.api_id}' not found`, available_ids: apis.map(a => a.id) };

  const parts = api.github_path.split('/');
  if (parts.length < 3) return { error: `Malformed github_path: ${api.github_path}` };
  const [owner, repo, ...rest] = parts;
  const filePath = rest.join('/');

  const { token } = await getSecret<{ token: string }>(process.env.GITHUB_SECRET_ARN!);
  const resp = await axios.get(
    `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`,
    {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      validateStatus: () => true,
    },
  );
  if (resp.status === 404) return { error: `${filePath} not found in ${owner}/${repo}` };

  const raw = Buffer.from(resp.data.content, 'base64').toString('utf-8');
  const spec = yaml.load(raw);
  return { api_id: args.api_id, base_url: api.base_url, spec };
}
