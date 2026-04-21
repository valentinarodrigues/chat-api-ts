.PHONY: install bootstrap synth deploy destroy seed-secrets generate-catalog

install:
	npm install

bootstrap: install
	npx cdk bootstrap

synth: install
	npx cdk synth

deploy: install
	npx cdk deploy --require-approval never

destroy:
	npx cdk destroy

# Scan GitHub for repos with 'product' in the name and regenerate catalog.yaml
# Requires: GITHUB_TOKEN and GITHUB_ORG env vars
generate-catalog: install
	GITHUB_TOKEN=$(GITHUB_TOKEN) GITHUB_ORG=$(GITHUB_ORG) \
	  npx ts-node scripts/generate-catalog.ts

# Populate secrets after first deploy — fill in real values before running
seed-secrets:
	@echo "Seeding secrets (edit values in this target before running)"
	aws secretsmanager put-secret-value \
	  --secret-id chat-api/openai \
	  --secret-string '{"api_key":"<YOUR_OPENAI_KEY>"}'
	aws secretsmanager put-secret-value \
	  --secret-id chat-api/jira \
	  --secret-string '{"base_url":"https://your-org.atlassian.net","email":"you@example.com","api_token":"<JIRA_TOKEN>"}'
	aws secretsmanager put-secret-value \
	  --secret-id chat-api/confluence \
	  --secret-string '{"base_url":"https://your-org.atlassian.net","email":"you@example.com","api_token":"<CONFLUENCE_TOKEN>"}'
	aws secretsmanager put-secret-value \
	  --secret-id chat-api/github \
	  --secret-string '{"token":"<GITHUB_PAT>"}'
	aws secretsmanager put-secret-value \
	  --secret-id chat-api/api-auth \
	  --secret-string '{"token":"<INTERNAL_API_BEARER_TOKEN>"}'
