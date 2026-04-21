import axios from 'axios';
import type { ChatCompletionTool } from 'openai/resources';
import { getSecret } from '../secrets';

interface ConfluenceConfig { base_url: string; email: string; api_token: string; }

let _cfg: ConfluenceConfig | null = null;
async function confluenceConfig() {
  if (!_cfg) _cfg = await getSecret<ConfluenceConfig>(process.env.CONFLUENCE_SECRET_ARN!);
  return {
    baseUrl: _cfg!.base_url.replace(/\/$/, ''),
    auth: { username: _cfg!.email, password: _cfg!.api_token },
  };
}

export const SEARCH_CONFLUENCE_TOOL: ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'search_confluence',
    description: 'Search Confluence pages and documentation (read-only).',
    parameters: {
      type: 'object',
      properties: {
        query:     { type: 'string', description: 'Search text or CQL query' },
        space_key: { type: 'string', description: 'Confluence space key to scope search (optional)' },
        limit:     { type: 'number', description: 'Max results to return (default 10)' },
      },
      required: ['query'],
    },
  },
};

export const GET_CONFLUENCE_PAGE_TOOL: ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'get_confluence_page',
    description: 'Get the content of a Confluence page by page ID (read-only).',
    parameters: {
      type: 'object',
      properties: {
        page_id: { type: 'string', description: 'Confluence page ID (numeric string)' },
      },
      required: ['page_id'],
    },
  },
};

export async function search_confluence(args: { query: string; space_key?: string; limit?: number }) {
  const { baseUrl, auth } = await confluenceConfig();
  let cql = `text ~ "${args.query}" AND type IN (page, blogpost)`;
  if (args.space_key) cql += ` AND space = "${args.space_key}"`;

  const { data } = await axios.get(`${baseUrl}/wiki/rest/api/content/search`, {
    auth,
    params: { cql, limit: args.limit ?? 10 },
    timeout: 10_000,
  });
  return {
    total: data.totalSize,
    results: (data.results as any[]).map(r => ({
      id: r.id,
      title: r.title,
      type: r.type,
      url: `${baseUrl}/wiki${r._links.webui}`,
    })),
  };
}

export async function get_confluence_page(args: { page_id: string }) {
  const { baseUrl, auth } = await confluenceConfig();
  const { data } = await axios.get(`${baseUrl}/wiki/rest/api/content/${args.page_id}`, {
    auth,
    params: { expand: 'body.view,version,space' },
    timeout: 10_000,
  });

  const bodyHtml: string = data.body?.view?.value ?? '';
  const bodyText = bodyHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 4000);

  return {
    id: data.id,
    title: data.title,
    space: data.space?.key,
    version: data.version?.number,
    url: `${baseUrl}/wiki${data._links.webui}`,
    body: bodyText,
  };
}
