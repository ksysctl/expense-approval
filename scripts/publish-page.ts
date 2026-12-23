import { readFile } from "node:fs/promises";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { build } from "esbuild";
import { createS3Client } from "../src/libs";
import { StackOutput } from "../src/stack";
import { apiUrl, readOutput } from "./outputs";

const s3 = createS3Client();
const Bucket = readOutput(StackOutput.WebBucket);

/**
 * Bundles the page's code with the addresses that are only known after a deploy.
 *
 * @returns {Promise<Uint8Array>} The minified JavaScript.
 * @throws {Error} If esbuild returns no file.
 */
const buildScript = async (): Promise<Uint8Array> => {
  const { outputFiles } = await build({
    entryPoints: ["src/web/main.ts"],
    bundle: true,
    minify: true,
    format: "esm",
    write: false,
    define: {
      API_URL: JSON.stringify(apiUrl()),
      LOGIN_URL: JSON.stringify(readOutput(StackOutput.LoginUrl)),
      CLIENT_ID: JSON.stringify(readOutput(StackOutput.ClientId)),
    },
  });
  const [script] = outputFiles;

  if (!script) throw new Error("esbuild returned no script");

  return script.contents;
};

/**
 * Uploads one file of the page.
 *
 * @param {string} Key - The file's name in the bucket.
 * @param {string} ContentType - The media type that browsers get.
 * @param {Uint8Array} Body - The file's content.
 */
const publish = async (Key: string, ContentType: string, Body: Uint8Array): Promise<void> => {
  // The names never change, so browsers and CloudFront have to ask for a newer version.
  await s3.send(new PutObjectCommand({ Bucket, Key, ContentType, Body, CacheControl: "no-cache" }));
};

const [html, css, script] = await Promise.all([
  readFile("src/web/index.html"),
  readFile("src/web/style.css"),
  buildScript(),
]);
// The files that index.html loads go first, so it never points at something missing.
await Promise.all([publish("style.css", "text/css", css), publish("main.js", "text/javascript", script)]);
await publish("index.html", "text/html; charset=utf-8", html);
console.log(`Page: ${readOutput(StackOutput.PageUrl)}`);
