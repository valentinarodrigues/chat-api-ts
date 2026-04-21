import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { v4 as uuidv4 } from 'uuid';
import { ChatEngine } from './chat-engine';
import { SessionManager } from './session-manager';

const VALID_ROLES = new Set(['consumer', 'product_owner', 'developer']);

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    const body = JSON.parse(event.body ?? '{}') as Record<string, unknown>;
    const role      = String(body.role      ?? '').toLowerCase();
    const message   = String(body.message   ?? '').trim();
    const sessionId = String(body.sessionId ?? '') || uuidv4();

    if (!VALID_ROLES.has(role)) {
      return resp(400, { error: `role must be one of: ${[...VALID_ROLES].sort().join(', ')}` });
    }
    if (!message) {
      return resp(400, { error: 'message is required' });
    }

    const session = new SessionManager(sessionId, role);
    const history = await session.load();

    const engine = new ChatEngine(role);
    const { reply, updatedHistory } = await engine.chat(message, history);

    await session.save(updatedHistory);

    return resp(200, { sessionId, role, reply });
  } catch (err) {
    console.error('Unhandled error:', err);
    return resp(500, { error: 'Internal server error' });
  }
};

function resp(statusCode: number, body: object): APIGatewayProxyResult {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
    body: JSON.stringify(body),
  };
}
