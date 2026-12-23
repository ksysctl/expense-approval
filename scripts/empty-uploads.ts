import { DeleteObjectsCommand, paginateListObjectsV2, S3Client } from "@aws-sdk/client-s3";
import { StackOutput } from "../src/stack";
import { readOutput } from "./outputs";

const s3 = new S3Client();
const Bucket = readOutput(StackOutput.UploadsBucket);

for await (const { Contents = [] } of paginateListObjectsV2({ client: s3 }, { Bucket })) {
  if (!Contents.length) continue;
  const Objects = Contents.map(({ Key }) => ({ Key }));
  const { Errors = [] } = await s3.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects } }));
  if (Errors.length) throw new Error(`could not delete ${Errors.length} objects from ${Bucket}`);
}
