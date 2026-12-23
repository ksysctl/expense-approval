import { RemovalPolicy, Stack } from "aws-cdk-lib";
import {
  CfnDistribution,
  Distribution,
  ResponseHeadersPolicy,
  S3OriginAccessControl,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { S3BucketOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import { BlockPublicAccess, Bucket, BucketEncryption } from "aws-cdk-lib/aws-s3";
import type { Construct } from "constructs";
import { resourceName } from "./naming";

/** Where the page is deployed. */
export interface WebPageProps {
  readonly stage: string;
  readonly localEndpoint?: string;
}

/** What the rest of the stack needs to know about the page. */
export interface WebPage {
  readonly bucket: Bucket;
  /** The page's address, as browsers send it in the Origin header. */
  readonly origin: string;
}

/**
 * MiniStack has no HTTPS, and a browser cannot open its cloudfront.net address. Browsers do resolve
 * every name under .localhost to this computer, so the page gets one of those.
 *
 * @param {Distribution} distribution - The distribution to give the address to.
 * @param {string} name - The first part of the host name.
 * @param {string} endpoint - MiniStack's address, for its port.
 * @returns {string} The page's local address.
 * @throws {Error} If CDK changes how it builds a distribution.
 */
const serveLocally = (distribution: Distribution, name: string, endpoint: string): string => {
  const { defaultChild } = distribution.node;

  if (!(defaultChild instanceof CfnDistribution)) throw new Error("the distribution has no CloudFormation resource");

  const host = `${name}.localhost`;
  // CDK only accepts an alias with a certificate, as AWS does.
  defaultChild.addPropertyOverride("DistributionConfig.Aliases", [host]);

  return `http://${host}:${new URL(endpoint).port}`;
};

/**
 * Creates the private bucket for the page, and the CloudFront distribution that serves it.
 *
 * @param {Construct} scope - The CDK construct that will contain the resources.
 * @param {WebPageProps} props - The stage, and MiniStack's address if it runs there.
 * @returns {WebPage} The bucket to publish to, and the page's address.
 */
export const createWebPage = (scope: Construct, { stage, localEndpoint }: WebPageProps): WebPage => {
  const { account } = Stack.of(scope);
  const name = resourceName({ stage, name: "expenses", type: "web" });

  const bucket = new Bucket(scope, "WebBucket", {
    bucketName: resourceName({ stage, name: `web-${account}`, type: "bucket" }),
    blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
    encryption: BucketEncryption.S3_MANAGED,
    // MiniStack's CloudFront reads the bucket without HTTPS, so there this would block the page.
    enforceSSL: !localEndpoint,
    // The page is published again by every deploy. `npm run destroy` empties the bucket first.
    removalPolicy: RemovalPolicy.DESTROY,
  });

  const distribution = new Distribution(scope, "WebDistribution", {
    // A distribution has no name of its own, and the console shows this instead.
    comment: name,
    defaultRootObject: "index.html",
    defaultBehavior: {
      origin: S3BucketOrigin.withOriginAccessControl(bucket, {
        originAccessControl: new S3OriginAccessControl(scope, "WebOac", {
          originAccessControlName: resourceName({ stage, name: "web", type: "oac" }),
        }),
      }),
      viewerProtocolPolicy: localEndpoint ? ViewerProtocolPolicy.ALLOW_ALL : ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      responseHeadersPolicy: ResponseHeadersPolicy.SECURITY_HEADERS,
    },
  });

  return {
    bucket,
    origin: localEndpoint
      ? serveLocally(distribution, name, localEndpoint)
      : `https://${distribution.distributionDomainName}`,
  };
};
