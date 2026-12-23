import { isRecord } from "./guards";

const CSV_EXTENSION = ".csv";

export const uploadKey = (reportId: string): string => `${reportId}${CSV_EXTENSION}`;

export const reportIdFromKey = (key: string): string => {
  const reportId = key.endsWith(CSV_EXTENSION) ? key.slice(0, -CSV_EXTENSION.length) : "";
  if (!reportId) throw new Error(`"${key}" is not the key of an upload`);
  return reportId;
};

const objectKey = (record: unknown): string => {
  const s3 = isRecord(record) ? record.s3 : undefined;
  const object = isRecord(s3) ? s3.object : undefined;
  const key = isRecord(object) ? object.key : undefined;
  if (typeof key !== "string") throw new Error("S3 record has no object key");
  // S3 form-encodes keys in events: a space arrives as "+".
  return decodeURIComponent(key.replaceAll("+", " "));
};

export const parseUploadedKeys = (messageBody: string): readonly string[] => {
  const event: unknown = JSON.parse(messageBody);
  if (!isRecord(event)) throw new Error("message is not an S3 event");
  // S3 sends this once, without records, when the notification is set up.
  if (event.Event === "s3:TestEvent") return [];
  if (!Array.isArray(event.Records)) throw new Error("message is not an S3 event");
  return event.Records.map(objectKey);
};
