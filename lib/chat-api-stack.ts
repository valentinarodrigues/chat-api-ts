import * as cdk from 'aws-cdk-lib';
import {
  Duration,
  RemovalPolicy,
  aws_apigateway as apigw,
  aws_dynamodb as dynamodb,
  aws_iam as iam,
  aws_lambda_nodejs as lambdaNode,
  aws_logs as logs,
  aws_secretsmanager as sm,
} from 'aws-cdk-lib';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import * as path from 'path';

export class ChatApiStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // ── DynamoDB: chat session history ──────────────────────────────────────
    const sessionsTable = new dynamodb.Table(this, 'ChatSessions', {
      tableName: 'chat-sessions',
      partitionKey: { name: 'sessionId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.RETAIN,
      timeToLiveAttribute: 'ttl',
    });

    // ── Secrets ─────────────────────────────────────────────────────────────
    const openaiSecret = new sm.Secret(this, 'OpenAISecret', {
      secretName: 'chat-api/openai',
      description: '{"api_key": "<your OpenAI key>"}',
    });
    const jiraSecret = new sm.Secret(this, 'JiraSecret', {
      secretName: 'chat-api/jira',
      description: '{"base_url":"https://your-org.atlassian.net","email":"x@y.com","api_token":"..."}',
    });
    const confluenceSecret = new sm.Secret(this, 'ConfluenceSecret', {
      secretName: 'chat-api/confluence',
      description: '{"base_url":"https://your-org.atlassian.net","email":"x@y.com","api_token":"..."}',
    });
    const githubSecret = new sm.Secret(this, 'GitHubSecret', {
      secretName: 'chat-api/github',
      description: '{"token": "<GitHub PAT with read:repo,read:org>"}',
    });
    const apiAuthSecret = new sm.Secret(this, 'ApiAuthSecret', {
      secretName: 'chat-api/api-auth',
      description: '{"token": "<Bearer token for all internal API calls>"}',
    });

    // ── Lambda (NodejsFunction bundles TypeScript via esbuild) ───────────────
    const fn = new lambdaNode.NodejsFunction(this, 'ChatHandler', {
      functionName: 'chat-api-handler',
      runtime: Runtime.NODEJS_20_X,
      entry: path.join(__dirname, '..', 'lambda', 'handler.ts'),
      handler: 'handler',
      timeout: Duration.seconds(60),
      memorySize: 512,
      bundling: {
        minify: true,
        sourceMap: false,
        // vendor_mapping.json must be available at runtime
        commandHooks: {
          beforeBundling: () => [],
          beforeInstall: () => [],
          afterBundling: (inputDir, outputDir) => [
            `mkdir -p ${outputDir}/config`,
            `cp ${inputDir}/lambda/config/vendor_mapping.json ${outputDir}/config/`,
            `cp ${inputDir}/lambda/config/catalog.yaml ${outputDir}/config/`,
          ],
        },
      },
      environment: {
        SESSIONS_TABLE:        sessionsTable.tableName,
        API_USAGE_TABLE:       'api-usage',
        OPENAI_SECRET_ARN:     openaiSecret.secretArn,
        JIRA_SECRET_ARN:       jiraSecret.secretArn,
        CONFLUENCE_SECRET_ARN: confluenceSecret.secretArn,
        GITHUB_SECRET_ARN:     githubSecret.secretArn,
        OPENAI_MODEL:          'gpt-4o',
        MOCK_MODE:             'true',           // set to 'false' when real api-usage table is ready
        API_AUTH_SECRET_ARN:   apiAuthSecret.secretArn,
      },
    });

    // ── IAM: sessions table (read/write) ─────────────────────────────────────
    sessionsTable.grantReadWriteData(fn);

    // ── IAM: existing api-usage table (read-only) ────────────────────────────
    fn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:Scan'],
      resources: [
        `arn:aws:dynamodb:${this.region}:${this.account}:table/api-usage`,
        `arn:aws:dynamodb:${this.region}:${this.account}:table/api-usage/index/*`,
      ],
    }));

    // ── IAM: Secrets (read-only) ─────────────────────────────────────────────
    [openaiSecret, jiraSecret, confluenceSecret, githubSecret, apiAuthSecret].forEach(s => s.grantRead(fn));

    // ── API Gateway ──────────────────────────────────────────────────────────
    const logGroup = new logs.LogGroup(this, 'ApiAccessLogs', {
      logGroupName: '/aws/apigateway/chat-api',
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const api = new apigw.RestApi(this, 'ChatApi', {
      restApiName: 'chat-api',
      description: 'GenAI chat endpoint for consumers, product owners, and developers',
      deployOptions: {
        stageName: 'v1',
        accessLogDestination: new apigw.LogGroupLogDestination(logGroup),
        accessLogFormat: apigw.AccessLogFormat.jsonWithStandardFields(),
        throttlingRateLimit: 100,
        throttlingBurstLimit: 200,
      },
      defaultCorsPreflightOptions: {
        allowOrigins: apigw.Cors.ALL_ORIGINS,
        allowMethods: ['POST', 'OPTIONS'],
        allowHeaders: ['Content-Type', 'x-api-key'],
      },
    });

    const chatResource = api.root.addResource('chat');
    chatResource.addMethod(
      'POST',
      new apigw.LambdaIntegration(fn, { timeout: Duration.seconds(55) }),
      {
        apiKeyRequired: true,
        methodResponses: [
          { statusCode: '200' },
          { statusCode: '400' },
          { statusCode: '500' },
        ],
      },
    );

    // ── API key + usage plan ─────────────────────────────────────────────────
    const apiKey = api.addApiKey('DefaultApiKey', { apiKeyName: 'chat-api-default-key' });
    const plan = api.addUsagePlan('DefaultUsagePlan', {
      name: 'chat-api-default',
      throttle: { rateLimit: 100, burstLimit: 200 },
      quota: { limit: 10_000, period: apigw.Period.DAY },
    });
    plan.addApiStage({ stage: api.deploymentStage });
    plan.addApiKey(apiKey);

    // ── Outputs ──────────────────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'ApiUrl', { value: `${api.url}chat`, description: 'POST /chat endpoint' });
    new cdk.CfnOutput(this, 'ApiKeyId', { value: apiKey.keyId, description: 'Retrieve value via AWS console or CLI' });
    new cdk.CfnOutput(this, 'SessionsTable', { value: sessionsTable.tableName });
  }
}
