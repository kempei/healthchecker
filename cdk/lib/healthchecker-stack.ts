import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaNodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';

export interface HealthCheckerStackProps extends cdk.StackProps {
  auth0Domain: string;
  auth0Audience: string;
  auth0ClientId: string;
  sesFromEmail: string;
  allowedEmails: string[];
}

export class HealthCheckerStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: HealthCheckerStackProps) {
    super(scope, id, props);

    // ------------------------------------------------------------------ S3
    const dataBucket = new s3.Bucket(this, 'DataBucket', {
      bucketName: `hc-data-${this.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      lifecycleRules: [
        { prefix: 'results/', expiration: cdk.Duration.days(366) },
      ],
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const dashboardBucket = new s3.Bucket(this, 'DashboardBucket', {
      bucketName: `hc-dashboard-${this.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // -------------------------------------------------------------- CloudFront
    const oac = new cloudfront.S3OriginAccessControl(this, 'DashboardOAC', {
      description: 'OAC for Health Checker Dashboard',
    });

    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(dashboardBucket, {
          originAccessControl: oac,
        }),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED, // disable cache for config.js
      },
      defaultRootObject: 'index.html',
      errorResponses: [
        { httpStatus: 403, responseHttpStatus: 200, responsePagePath: '/index.html' },
        { httpStatus: 404, responseHttpStatus: 200, responsePagePath: '/index.html' },
      ],
    });

    const dashboardUrl = `https://${distribution.distributionDomainName}`;

    // --------------------------------------------------------------- Lambda: checker
    const checkerFn = new lambdaNodejs.NodejsFunction(this, 'CheckerFunction', {
      functionName: 'hc-checker',
      entry: path.join(__dirname, '../../lambda/checker/index.ts'),
      projectRoot: path.join(__dirname, '../..'),
      depsLockFilePath: path.join(__dirname, '../package-lock.json'),
      runtime: lambda.Runtime.NODEJS_26_X,
      timeout: cdk.Duration.seconds(60),
      memorySize: 256,
      environment: {
        DATA_BUCKET_NAME: dataBucket.bucketName,
        SES_FROM_EMAIL: props.sesFromEmail,
        DASHBOARD_URL: dashboardUrl,
      },
      bundling: {
        externalModules: ['@aws-sdk/*'],
      },
    });

    dataBucket.grantReadWrite(checkerFn);
    checkerFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['ses:SendEmail'],
      resources: ['*'],
    }));

    new events.Rule(this, 'CheckerSchedule', {
      ruleName: 'hc-checker-schedule',
      schedule: events.Schedule.rate(cdk.Duration.minutes(1)),
      targets: [new targets.LambdaFunction(checkerFn)],
    });

    // --------------------------------------------------------------- Lambda: api
    const apiFn = new lambdaNodejs.NodejsFunction(this, 'ApiFunction', {
      functionName: 'hc-api',
      entry: path.join(__dirname, '../../lambda/api/index.ts'),
      projectRoot: path.join(__dirname, '../..'),
      depsLockFilePath: path.join(__dirname, '../package-lock.json'),
      runtime: lambda.Runtime.NODEJS_26_X,
      timeout: cdk.Duration.seconds(30),
      memorySize: 256,
      environment: {
        DATA_BUCKET_NAME: dataBucket.bucketName,
        AUTH0_DOMAIN: props.auth0Domain,
        AUTH0_AUDIENCE: props.auth0Audience,
        ALLOWED_ORIGIN: dashboardUrl,
        ALLOWED_EMAILS: props.allowedEmails.join(','),
      },
      bundling: {
        externalModules: ['@aws-sdk/*'],
      },
    });

    dataBucket.grantReadWrite(apiFn);

    const fnUrl = apiFn.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
    });

    // --------------------------------------------------------------- Dashboard deploy
    // Generate config.js with runtime values and deploy with static assets
    new s3deploy.BucketDeployment(this, 'DashboardDeployment', {
      sources: [
        s3deploy.Source.asset(path.join(__dirname, '../../dashboard')),
        s3deploy.Source.data(
          'config.js',
          cdk.Lazy.string({
            produce: () =>
              `window.APP_CONFIG = ${JSON.stringify({
                auth0Domain: props.auth0Domain,
                auth0ClientId: props.auth0ClientId,
                auth0Audience: props.auth0Audience,
                apiUrl: fnUrl.url,
              })};`,
          }),
        ),
      ],
      destinationBucket: dashboardBucket,
      distribution,
      distributionPaths: ['/*'],
    });

    // --------------------------------------------------------------- Outputs
    new cdk.CfnOutput(this, 'DashboardUrl', {
      value: dashboardUrl,
      description: 'ダッシュボード URL',
    });
    new cdk.CfnOutput(this, 'ApiUrl', {
      value: fnUrl.url,
      description: 'API Lambda Function URL',
    });
    new cdk.CfnOutput(this, 'DataBucketName', {
      value: dataBucket.bucketName,
    });
  }
}
