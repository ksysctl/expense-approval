import { DeleteObjectsCommand, paginateListObjectsV2 } from "@aws-sdk/client-s3";
import { createS3Client } from "../src/libs";
import { StackOutput } from "../src/stack";
import { readOutput } from "./outputs";

const s3 = createS3Client();

/**
 * Deletes every object, because CloudFormation refuses to delete a bucket that has any.
 *
 * @param {string} Bucket - The bucket's name.
 * @throws {Error} If S3 could not delete some of the objects.
 */
const emptyBucket = async (Bucket: string): Promise<void> => {
  for await (const { Contents = [] } of paginateListObjectsV2({ client: s3 }, { Bucket })) {
    if (!Contents.length) continue;

    const Objects = Contents.map(({ Key }) => ({ Key }));
    const { Errors = [] } = await s3.send(new DeleteObjectsCommand({
      Bucket,
      Delete: { Objects },
    }));

    if (Errors.length) throw new Error(`could not delete ${Errors.length} objects from ${Bucket}`);
  }
};

// Both names are read before anything is deleted, so a missing one leaves both buckets as they are.
const buckets = [StackOutput.UploadsBucket, StackOutput.WebBucket].map((name) => readOutput(name));
await Promise.all(buckets.map(emptyBucket));
