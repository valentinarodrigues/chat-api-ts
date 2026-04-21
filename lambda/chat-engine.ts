import OpenAI from 'openai';
import type { ChatCompletionMessageParam } from 'openai/resources';
import { getSecret } from './secrets';
import { getToolsForRole, executeTool } from './tools/registry';

const SYSTEM_PROMPTS: Record<string, string> = {
  consumer: `You are a helpful assistant for API consumers. You can look up API usage data to help
users understand their consumption patterns — which APIs they called, how often, and when.
You also have access to vendor mapping so you can explain which underlying tables and packages
back a given API. Be concise and data-driven.`,

  product_owner: `You are a helpful assistant for product owners managing API services.

You have access to:
- API usage data (DynamoDB): which APIs were called, call counts, and caller IDs
- Vendor mapping: API → DynamoDB tables → packages
- Jira (read-only): issues, sprints, status
- Confluence (read-only): documentation and knowledge base

Use these tools together to provide insights about API adoption, project status,
and product documentation. Highlight trends and anomalies when relevant.`,

  developer: `You are a technical assistant for developers working with API services.

You have access to:
- API usage data (DynamoDB): call counts, caller IDs, date ranges
- Vendor mapping: API → DynamoDB tables (e.g. YA, YB) → packages (e.g. ZA, ZB)
- Jira (read-only): issues and sprints
- Confluence (read-only): technical documentation
- GitHub (read-only): repos, PRs, issues, code search

Correlate data across tools when helpful — e.g. link high API call volume to a recent PR,
or trace an API through its vendor table/package chain. Be precise and technical.`,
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
