import axios from 'axios';
import type { ChatCompletionTool } from 'openai/resources';
import { getSecret } from '../secrets';
import { loadCatalog } from './catalog-tools';

let _tokenCache: string | null = null;

async function bearerToken(): Promise<string> {
  if (!_tokenCache) {
    const secret = await getSecret<{ token: string }>(process.env.API_AUTH_SECRET_ARN!);
    _tokenCache = secret.token;
  }
  return _tokenCache;
}

function baseUrl(apiId: string): string {
  const api = loadCatalog().find(a => a.id === apiId);
  if (!api) throw new Error(`API '${apiId}' not found in catalog`);
  return api.base_url.replace(/\/$/, '');
}

export const EXECUTE_API_CALL_TOOL: ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'execute_api_call',
    description:
      'Execute an HTTP call to an internal API after the user has confirmed the drafted request. ' +
      "Only call this after the user explicitly confirms ('execute', 'yes go ahead', 'change X then execute'). " +
      'Never call without user confirmation.',
    parameters: {
      type: 'object',
      properties: {
        api_id:       { type: 'string', description: "API catalog ID (e.g. 'weather-product')" },
        method:       { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
        path:         { type: 'string', description: 'Endpoint path (e.g. /forecast/daily)' },
        path_params:  { type: 'object', description: 'Values to substitute into path placeholders' },
        query_params: { type: 'object', description: 'URL query string parameters' },
        body:         { type: 'object', description: 'JSON request body for POST/PUT/PATCH' },
      },
      required: ['api_id', 'method', 'path'],
    },
  },
};

export async function execute_api_call(args: {
  api_id: string; method: string; path: string;
  path_params?: Record<string, string>;
  query_params?: Record<string, string>;
  body?: Record<string, unknown>;
}) {
  let resolvedPath = args.path;
  for (const [k, v] of Object.entries(args.path_params ?? {})) {
    resolvedPath = resolvedPath.replace(`{${k}}`, String(v));
  }

  const url = `${baseUrl(args.api_id)}${resolvedPath}`;
  const token = await bearerToken();

  const resp = await axios.request({
    method: args.method.toLowerCase() as any,
    url,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    params: args.query_params,
    data: args.body,
    validateStatus: () => true,
    timeout: 30_000,
  });

  const isJson = String(resp.headers['content-type'] ?? '').includes('application/json');
  return {
    success:      resp.status >= 200 && resp.status < 300,
    status_code:  resp.status,
    url,
    method:       args.method.toUpperCase(),
    request_body: args.body,
    response:     isJson ? resp.data : String(resp.data),
  };
}
