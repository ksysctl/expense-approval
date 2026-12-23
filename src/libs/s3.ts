import { S3Client } from "@aws-sdk/client-s3";

/**
 * Creates a client that works on AWS and on MiniStack. Use it instead of `new S3Client`.
 *
 * @returns {S3Client} The client. Create it once, outside the handler.
 */
export const createS3Client = (): S3Client =>
  new S3Client({
    // By default the SDK signs the checksum of an empty body into upload URLs, and S3 then
    // rejects the CSV.
    requestChecksumCalculation: "WHEN_REQUIRED",
    // Only set on MiniStack, which does not recognise the bucket in "bucket.localhost".
    forcePathStyle: Boolean(process.env.AWS_ENDPOINT_URL),
  });
