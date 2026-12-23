import { SQSClient, StartMessageMoveTaskCommand } from "@aws-sdk/client-sqs";
import { StackOutput } from "../src/stack";
import { readOutput } from "./outputs";

// Without a destination, SQS returns each message to the queue it came from.
await new SQSClient().send(new StartMessageMoveTaskCommand({ SourceArn: readOutput(StackOutput.UploadsDlq) }));
console.log("Failed uploads are on their way back to the queue");
