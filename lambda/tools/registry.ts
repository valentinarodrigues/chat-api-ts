import type { ChatCompletionTool } from 'openai/resources';

import {
  QUERY_API_USAGE_TOOL, query_api_usage,
  GET_TOP_CALLERS_TOOL,  get_top_callers,
} from './dynamo-tools';
import { SEARCH_JIRA_TOOL, search_jira, GET_JIRA_ISSUE_TOOL, get_jira_issue }             from './jira-tools';
import { SEARCH_CONFLUENCE_TOOL, search_confluence, GET_CONFLUENCE_PAGE_TOOL, get_confluence_page } from './confluence-tools';
import { SEARCH_GITHUB_TOOL, search_github, GET_GITHUB_PR_TOOL, get_github_pr }            from './github-tools';
import { GET_VENDOR_MAPPING_TOOL, get_vendor_mapping }                                      from './vendor-mapping';

type ToolHandler = (args: Record<string, unknown>) => unknown | Promise<unknown>;

const HANDLERS: Record<string, ToolHandler> = {
  query_api_usage:      args => query_api_usage(args as any),
  get_top_callers:      args => get_top_callers(args as any),
  search_jira:          args => search_jira(args as any),
  get_jira_issue:       args => get_jira_issue(args as any),
  search_confluence:    args => search_confluence(args as any),
  get_confluence_page:  args => get_confluence_page(args as any),
  search_github:        args => search_github(args as any),
  get_github_pr:        args => get_github_pr(args as any),
  get_vendor_mapping:   args => get_vendor_mapping(args as any),
};

const USAGE_TOOLS    = [QUERY_API_USAGE_TOOL, GET_TOP_CALLERS_TOOL, GET_VENDOR_MAPPING_TOOL];
const ATLASSIAN_TOOLS = [SEARCH_JIRA_TOOL, GET_JIRA_ISSUE_TOOL, SEARCH_CONFLUENCE_TOOL, GET_CONFLUENCE_PAGE_TOOL];
const GITHUB_TOOLS   = [SEARCH_GITHUB_TOOL, GET_GITHUB_PR_TOOL];

export const ROLE_TOOLS: Record<string, ChatCompletionTool[]> = {
  consumer:      USAGE_TOOLS,
  product_owner: [...USAGE_TOOLS, ...ATLASSIAN_TOOLS],
  developer:     [...USAGE_TOOLS, ...ATLASSIAN_TOOLS, ...GITHUB_TOOLS],
};

export function getToolsForRole(role: string): ChatCompletionTool[] {
  return ROLE_TOOLS[role] ?? [];
}

export async function executeTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  const handler = HANDLERS[name];
  if (!handler) return { error: `Unknown tool: ${name}` };
  try {
    return await handler(args);
  } catch (err) {
    return { error: String(err), tool: name };
  }
}
