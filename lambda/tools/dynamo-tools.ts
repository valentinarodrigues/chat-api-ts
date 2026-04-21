import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import type { ChatCompletionTool } from 'openai/resources';
import { MOCK_API_USAGE, type UsageRecord } from '../mocks/api-usage';

const MOCK_MODE = process.env.MOCK_MODE === 'true';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const QUERY_API_USAGE_TOOL: ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'query_api_usage',
    description:
      'Query API usage statistics. Returns records of which APIs were called, ' +
      'how many times, and by whom. Filter by API name, caller ID, or date range.',
    parameters: {
      type: 'object',
      properties: {
        api_name:   { type: 'string', description: "API name to filter by (e.g. 'payment-api')" },
        caller_id:  { type: 'string', description: 'Caller/consumer ID to filter by' },
        start_date: { type: 'string', description: 'Start date filter, format YYYY-MM-DD' },
        end_date:   { type: 'string', description: 'End date filter, format YYYY-MM-DD' },
        limit:      { type: 'number', description: 'Max records to return (default 20)' },
      },
    },
  },
};

export const GET_TOP_CALLERS_TOOL: ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'get_top_callers',
    description: 'Get the top callers ranked by total call count, optionally scoped to one API.',
    parameters: {
      type: 'object',
      properties: {
        api_name: { type: 'string', description: 'Scope to this API name (optional)' },
        limit:    { type: 'number', description: 'Number of top callers to return (default 10)' },
      },
    },
  },
};

// ── Mock helpers ─────────────────────────────────────────────────────────────

function mockQuery(args: {
  api_name?: string; caller_id?: string;
  start_date?: string; end_date?: string; limit?: number;
}) {
  let items = MOCK_API_USAGE as UsageRecord[];
  if (args.api_name)   items = items.filter(i => i.apiName   === args.api_name);
  if (args.caller_id)  items = items.filter(i => i.callerId  === args.caller_id);
  if (args.start_date) items = items.filter(i => i.date >= args.start_date!);
  if (args.end_date)   items = items.filter(i => i.date <= args.end_date!);
  items = [...items].sort((a, b) => b.date.localeCompare(a.date)).slice(0, args.limit ?? 20);
  return { items, count: items.length, source: 'mock' };
}

function mockTopCallers(args: { api_name?: string; limit?: number }) {
  let items = MOCK_API_USAGE as UsageRecord[];
  if (args.api_name) items = items.filter(i => i.apiName === args.api_name);

  const agg: Record<string, { callerId: string; totalCalls: number; apis: Record<string, number> }> = {};
  for (const item of items) {
    if (!agg[item.callerId]) agg[item.callerId] = { callerId: item.callerId, totalCalls: 0, apis: {} };
    agg[item.callerId].totalCalls += item.callCount;
    agg[item.callerId].apis[item.apiName] = (agg[item.callerId].apis[item.apiName] ?? 0) + item.callCount;
  }
  const ranked = Object.values(agg).sort((a, b) => b.totalCalls - a.totalCalls).slice(0, args.limit ?? 10);
  return { topCallers: ranked, source: 'mock' };
}

// ── Public functions ──────────────────────────────────────────────────────────

export async function query_api_usage(args: {
  api_name?: string; caller_id?: string;
  start_date?: string; end_date?: string; limit?: number;
}) {
  if (MOCK_MODE) return mockQuery(args);

  const table = process.env.API_USAGE_TABLE!;
  const limit = args.limit ?? 20;

  if (args.api_name && !args.caller_id) {
    const resp = await ddb.send(new QueryCommand({
      TableName: table,
      KeyConditionExpression: 'apiName = :api',
      ExpressionAttributeValues: { ':api': args.api_name },
      Limit: limit,
      ScanIndexForward: false,
    }));
    return { items: resp.Items ?? [], count: resp.Count ?? 0 };
  }

  if (args.caller_id) {
    const resp = await ddb.send(new QueryCommand({
      TableName: table,
      IndexName: 'callerIdIndex',
      KeyConditionExpression: 'callerId = :caller',
      ExpressionAttributeValues: { ':caller': args.caller_id },
      Limit: limit,
      ScanIndexForward: false,
    }));
    return { items: resp.Items ?? [], count: resp.Count ?? 0 };
  }

  const resp = await ddb.send(new ScanCommand({ TableName: table, Limit: limit }));
  return { items: resp.Items ?? [], count: resp.Count ?? 0 };
}

export async function get_top_callers(args: { api_name?: string; limit?: number }) {
  if (MOCK_MODE) return mockTopCallers(args);

  const table = process.env.API_USAGE_TABLE!;
  const resp = await ddb.send(new ScanCommand({
    TableName: table,
    ...(args.api_name && {
      FilterExpression: 'apiName = :api',
      ExpressionAttributeValues: { ':api': args.api_name },
    }),
  }));

  const items = resp.Items ?? [];
  const agg: Record<string, { callerId: string; totalCalls: number; apis: Record<string, number> }> = {};
  for (const item of items) {
    const caller = String(item['callerId'] ?? 'unknown');
    const api = String(item['apiName'] ?? 'unknown');
    const count = Number(item['callCount'] ?? 0);
    if (!agg[caller]) agg[caller] = { callerId: caller, totalCalls: 0, apis: {} };
    agg[caller].totalCalls += count;
    agg[caller].apis[api] = (agg[caller].apis[api] ?? 0) + count;
  }
  const ranked = Object.values(agg).sort((a, b) => b.totalCalls - a.totalCalls).slice(0, args.limit ?? 10);
  return { topCallers: ranked };
}
