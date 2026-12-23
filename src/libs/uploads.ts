import { isRecord } from "../types";

const CSV_EXTENSION = ".csv";

/** Where a report's CSV is stored in the uploads bucket. */
export const uploadKey = (reportId: string): string => `${reportId}${CSV_EXTENSION}`;

/** The reverse of `uploadKey`. Throws for an object that is not a report's CSV. */
export const reportIdFromKey = (key: string): string => {
  const reportId = key.endsWith(CSV_EXTENSION) ? key.slice(0, -CSV_EXTENSION.length) : "";
  if (!reportId) throw new Error(`"${key}" is not the key of an upload`);
  return reportId;
};

/** Reads the decoded object key from one record of an S3 event. */
const objectKey = (record: unknown): string => {
  const s3 = isRecord(record) ? record.s3 : undefined;
  const object = isRecord(s3) ? s3.object : undefined;
  const key = isRecord(object) ? object.key : undefined;
  if (typeof key !== "string") throw new Error("S3 record has no object key");
  // S3 form-encodes keys in events: a space arrives as "+".
  return decodeURIComponent(key.replaceAll("+", " "));
};

/** Reads the keys of the uploaded files from a queue message that S3 sent. */
export const parseUploadedKeys = (messageBody: string): readonly string[] => {
  const event: unknown = JSON.parse(messageBody);
  if (!isRecord(event)) throw new Error("message is not an S3 event");
  // S3 sends this once, without records, when the notification is set up.
  if (event.Event === "s3:TestEvent") return [];
  if (!Array.isArray(event.Records)) throw new Error("message is not an S3 event");
  return event.Records.map(objectKey);
};
