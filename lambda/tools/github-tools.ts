import axios from 'axios';
import type { ChatCompletionTool } from 'openai/resources';
import { getSecret } from '../secrets';

const GITHUB_API = 'https://api.github.com';

let _token: string | null = null;
async function githubHeaders() {
  if (!_token) {
    const secret = await getSecret<{ token: string }>(process.env.GITHUB_SECRET_ARN!);
    _token = secret.token;
  }
  return {
    Authorization: `Bearer ${_token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

export const SEARCH_GITHUB_TOOL: ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'search_github',
    description: 'Search GitHub repositories, code, issues, or commits (read-only).',
    parameters: {
      type: 'object',
      properties: {
        query:       { type: 'string', description: 'GitHub search query string' },
        search_type: {
          type: 'string',
          enum: ['repositories', 'code', 'issues', 'commits'],
          description: 'What to search (default: repositories)',
        },
        org: { type: 'string', description: 'GitHub org to scope the search (optional)' },
      },
      required: ['query'],
    },
  },
};

export const GET_GITHUB_PR_TOOL: ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'get_github_pr',
    description: 'Get details of a specific GitHub pull request (read-only).',
    parameters: {
      type: 'object',
      properties: {
        owner:     { type: 'string', description: 'Repo owner or org' },
        repo:      { type: 'string', description: 'Repository name' },
        pr_number: { type: 'number', description: 'Pull request number' },
      },
      required: ['owner', 'repo', 'pr_number'],
    },
  },
};

export async function search_github(args: {
  query: string; search_type?: string; org?: string;
}) {
  const type = args.search_type ?? 'repositories';
  const q = args.org ? `org:${args.org} ${args.query}` : args.query;
  const headers = await githubHeaders();

  const { data } = await axios.get(`${GITHUB_API}/search/${type}`, {
    headers,
    params: { q, per_page: 10 },
    timeout: 10_000,
  });

  const itemMap: Record<string, (i: any) => object> = {
    repositories: i => ({ name: i.full_name, description: i.description, stars: i.stargazers_count, url: i.html_url, language: i.language }),
    issues:       i => ({ title: i.title, number: i.number, state: i.state, url: i.html_url, repo: i.repository_url.split('/').pop() }),
    code:         i => ({ path: i.path, repo: i.repository.full_name, url: i.html_url }),
    commits:      i => ({ sha: i.sha.slice(0, 7), message: i.commit.message.split('\n')[0], repo: i.repository.full_name, url: i.html_url }),
  };

  return {
    total: data.total_count,
    items: (data.items as any[]).map(itemMap[type] ?? (i => i)),
  };
}

export async function get_github_pr(args: { owner: string; repo: string; pr_number: number }) {
  const headers = await githubHeaders();
  const { data } = await axios.get(
    `${GITHUB_API}/repos/${args.owner}/${args.repo}/pulls/${args.pr_number}`,
    { headers, timeout: 10_000 },
  );
  return {
    number: data.number,
    title: data.title,
    state: data.state,
    author: data.user.login,
    created_at: data.created_at,
    merged_at: data.merged_at,
    body: (data.body ?? '').slice(0, 1000),
    url: data.html_url,
    additions: data.additions,
    deletions: data.deletions,
    changed_files: data.changed_files,
    head_branch: data.head?.ref,
    base_branch: data.base?.ref,
  };
}
