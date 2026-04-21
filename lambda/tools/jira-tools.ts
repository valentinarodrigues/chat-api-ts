import axios from 'axios';
import type { ChatCompletionTool } from 'openai/resources';
import { getSecret } from '../secrets';

interface JiraConfig { base_url: string; email: string; api_token: string; }

let _jiraConfig: JiraConfig | null = null;
async function jiraConfig(): Promise<{ baseUrl: string; auth: { username: string; password: string } }> {
  if (!_jiraConfig) _jiraConfig = await getSecret<JiraConfig>(process.env.JIRA_SECRET_ARN!);
  return {
    baseUrl: _jiraConfig.base_url.replace(/\/$/, ''),
    auth: { username: _jiraConfig.email, password: _jiraConfig.api_token },
  };
}

export const SEARCH_JIRA_TOOL: ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'search_jira',
    description: 'Search Jira issues using JQL or keyword text (read-only).',
    parameters: {
      type: 'object',
      properties: {
        query:       { type: 'string', description: 'JQL or keyword (e.g. "project = API AND status = Open")' },
        max_results: { type: 'number', description: 'Max issues to return (default 10)' },
      },
      required: ['query'],
    },
  },
};

export const GET_JIRA_ISSUE_TOOL: ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'get_jira_issue',
    description: 'Get full details of a Jira issue by key, including last 5 comments (read-only).',
    parameters: {
      type: 'object',
      properties: {
        issue_key: { type: 'string', description: 'Jira issue key e.g. PROJ-123' },
      },
      required: ['issue_key'],
    },
  },
};

export async function search_jira(args: { query: string; max_results?: number }) {
  const { baseUrl, auth } = await jiraConfig();
  const { data } = await axios.get(`${baseUrl}/rest/api/3/issue/search`, {
    auth,
    params: {
      jql: args.query,
      maxResults: args.max_results ?? 10,
      fields: 'summary,status,assignee,priority,created,updated',
    },
    timeout: 10_000,
  });
  return {
    total: data.total,
    issues: (data.issues as any[]).map(i => ({
      key: i.key,
      summary: i.fields.summary,
      status: i.fields.status?.name,
      assignee: i.fields.assignee?.displayName,
      priority: i.fields.priority?.name,
      created: i.fields.created,
      updated: i.fields.updated,
    })),
  };
}

export async function get_jira_issue(args: { issue_key: string }) {
  const { baseUrl, auth } = await jiraConfig();
  const { data } = await axios.get(`${baseUrl}/rest/api/3/issue/${args.issue_key}`, {
    auth,
    params: { fields: 'summary,status,assignee,priority,description,comment,created,updated' },
    timeout: 10_000,
  });
  const f = data.fields;
  const comments = (f.comment?.comments ?? []).slice(-5);
  return {
    key: data.key,
    summary: f.summary,
    status: f.status?.name,
    assignee: f.assignee?.displayName,
    priority: f.priority?.name,
    description: f.description,
    created: f.created,
    updated: f.updated,
    recentComments: comments.map((c: any) => ({
      author: c.author?.displayName,
      body: c.body,
      created: c.created,
    })),
  };
}
