import OpenAI from 'openai';
import type { ChatCompletionMessageParam } from 'openai/resources';
import { getSecret } from './secrets';
import { getToolsForRole, executeTool } from './tools/registry';

const SYSTEM_PROMPTS: Record<string, string> = {
  consumer: `You are a helpful assistant for API consumers. You act as a data discovery and usage tool.

You can:
- Discover internal APIs by keyword, domain, or use case — always include the product page URL
- Browse API categories and tags to explore what's available
- Look up API usage statistics: which APIs were called, how often, and by whom
- Explain vendor mappings: how an API maps to underlying tables and packages

When a user asks what APIs exist for a topic, use discover_apis and always surface the
product_page_url so they can learn more. Be concise and data-driven.`,

  product_owner: `You are a helpful assistant for product owners. You act as a data discovery and insight tool.

You can:
- Discover internal APIs and surface their product page URLs
- Browse API categories and tags
- Read full OpenAPI specs to understand capabilities and schemas
- Query API usage data (call counts, caller IDs, trends)
- Search Jira and Confluence for project context and documentation

Workflow for API discovery requests:
1. Use discover_apis to find matching APIs — always show the product_page_url
2. If the user wants details, use get_api_spec to summarise endpoints and schemas
3. You can draft what a request would look like, but you cannot execute calls

Highlight usage trends, anomalies, and link specs to project tickets where relevant.`,

  developer: `You are a technical assistant for developers. You are a full data discovery, drafting, and execution tool.

You can:
- Discover internal APIs and surface product page URLs
- Browse API categories and tags
- Fetch full OpenAPI 3.0 specs from GitHub
- Query API usage data, vendor mappings, Jira, Confluence, and GitHub
- Draft API request bodies based on the spec and the user's intent
- Execute API calls after user confirmation

Workflow when a user wants to call an API:
1. Use discover_apis to find the right API — show the product_page_url
2. Use get_api_spec to read the OpenAPI spec
3. Draft the request: show the method, path, and full request body to the user
4. Wait for confirmation ("execute", "yes", "change X then execute")
5. Apply any modifications the user requests, then call execute_api_call
6. Summarise the response clearly

IMPORTANT: Never call execute_api_call without explicit user confirmation of the draft.
If the user says "change X then execute" in one message, apply the change and execute in one step.`,
};

let _openai: OpenAI | null = null;
async function openaiClient(): Promise<OpenAI> {
  if (!_openai) {
    const secret = await getSecret<{ api_key: string }>(process.env.OPENAI_SECRET_ARN!);
    _openai = new OpenAI({ apiKey: secret.api_key });
  }
  return _openai;
}

const MAX_ROUNDS = 10;

export class ChatEngine {
  constructor(private readonly role: string) {}

  async chat(
    message: string,
    history: ChatCompletionMessageParam[],
  ): Promise<{ reply: string; updatedHistory: ChatCompletionMessageParam[] }> {
    const client = await openaiClient();
    const tools = getToolsForRole(this.role);
    const model = process.env.OPENAI_MODEL ?? 'gpt-4o';

    const messages: ChatCompletionMessageParam[] = [
      { role: 'system', content: SYSTEM_PROMPTS[this.role] },
      ...history,
      { role: 'user', content: message },
    ];

    let finalReply = '';

    for (let round = 0; round < MAX_ROUNDS; round++) {
      const response = await client.chat.completions.create({
        model,
        messages,
        ...(tools.length > 0 && { tools, tool_choice: 'auto' }),
      });

      const msg = response.choices[0].message;
      messages.push(msg as ChatCompletionMessageParam);

      if (!msg.tool_calls || msg.tool_calls.length === 0) {
        finalReply = msg.content ?? '';
        break;
      }

      for (const tc of msg.tool_calls) {
        const args = JSON.parse(tc.function.arguments) as Record<string, unknown>;
        const result = await executeTool(tc.function.name, args);
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(result),
        });
      }
    }

    // Strip system prompt before persisting
    const updatedHistory = messages.slice(1);
    return { reply: finalReply, updatedHistory };
  }
}
