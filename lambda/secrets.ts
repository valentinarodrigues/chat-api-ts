import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';

const client = new SecretsManagerClient({});
const cache = new Map<string, unknown>();

export async function getSecret<T>(secretArn: string): Promise<T> {
  if (cache.has(secretArn)) return cache.get(secretArn) as T;
  const resp = await client.send(new GetSecretValueCommand({ SecretId: secretArn }));
  const value = JSON.parse(resp.SecretString ?? '{}') as T;
  cache.set(secretArn, value);
  return value;
}
