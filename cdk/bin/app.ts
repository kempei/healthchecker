import * as cdk from 'aws-cdk-lib';
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';
import { HealthCheckerStack } from '../lib/healthchecker-stack';

const SSM_PARAM = '/app/healthchecker';

interface HealthCheckerConfig {
  auth0Domain: string;
  auth0ClientId: string;
  auth0Audience: string;
  sesFromEmail: string;
  allowedEmails: string[];
}

async function main() {
  const region = process.env.CDK_DEFAULT_REGION ?? process.env.AWS_DEFAULT_REGION ?? 'ap-northeast-1';
  const ssm = new SSMClient({ region });

  let config: HealthCheckerConfig;
  try {
    const res = await ssm.send(new GetParameterCommand({ Name: SSM_PARAM, WithDecryption: true }));
    config = JSON.parse(res.Parameter!.Value!) as HealthCheckerConfig;
  } catch (e: any) {
    throw new Error(
      `SSM パラメータ "${SSM_PARAM}" の取得に失敗しました。\n` +
      `以下の形式で作成してください:\n` +
      `aws ssm put-parameter --name "${SSM_PARAM}" --type String --value '{\n` +
      `  "auth0Domain": "your-tenant.auth0.com",\n` +
      `  "auth0ClientId": "your-client-id",\n` +
      `  "auth0Audience": "https://your-api-identifier",\n` +
      `  "sesFromEmail": "no-reply@yourdomain.com"\n` +
      `}'\n\n原因: ${e.message}`,
    );
  }

  const app = new cdk.App();
  new HealthCheckerStack(app, 'HealthCheckerStack', {
    env: {
      account: process.env.CDK_DEFAULT_ACCOUNT,
      region,
    },
    ...config,
  });
}

main().catch(e => {
  console.error(e.message);
  process.exit(1);
});
