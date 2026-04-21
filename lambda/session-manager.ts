import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { ChatCompletionMessageParam } from 'openai/resources';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export class SessionManager {
  private readonly table = process.env.SESSIONS_TABLE!;

  constructor(private readonly sessionId: string, private readonly role: string) {}

  async load(): Promise<ChatCompletionMessageParam[]> {
    const resp = await ddb.send(new GetCommand({
      TableName: this.table,
      Key: { sessionId: this.sessionId },
    }));
    return (resp.Item?.messages as ChatCompletionMessageParam[]) ?? [];
  }

  async save(messages: ChatCompletionMessageParam[]): Promise<void> {
    await ddb.send(new PutCommand({
      TableName: this.table,
      Item: {
        sessionId: this.sessionId,
        role: this.role,
        messages,
        updatedAt: new Date().toISOString(),
      },
    }));
  }
}
