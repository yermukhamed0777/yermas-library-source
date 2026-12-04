"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { S3Client, HeadObjectCommand, PutObjectCommand, GetBucketCorsCommand,
  PutBucketCorsCommand, ListObjectsV2Command, CreateMultipartUploadCommand,
  UploadPartCommand, CompleteMultipartUploadCommand, AbortMultipartUploadCommand } = require("@aws-sdk/client-s3");

const config = process.env;
const root = __dirname;
const names = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_PUBLIC_BASE_URL"];
for (const name of names) assert(config[name]?.trim(), `Missing environment variable: ${name}`);
assert.match(config.R2_ACCOUNT_ID, /^[a-f\d]{32}$/i, "Invalid R2_ACCOUNT_ID format.");
const base = new URL(config.R2_PUBLIC_BASE_URL);
if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) throw Error("Invalid public base URL.");
if (!base.pathname.endsWith("/")) base.pathname += "/";
const client = new S3Client({
  endpoint: `https://${config.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  region: "auto", forcePathStyle: true, maxAttempts: 1,
  credentials: { accessKeyId: config.R2_ACCESS_KEY_ID, secretAccessKey: config.R2_SECRET_ACCESS_KEY },
  requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
});
const origins = ["https://yermas-library.vercel.app", "https://engineering-books-uzjd.vercel.app"];
const bucket = { Bucket: config.R2_BUCKET };

function safeError(error) {
  const name = /^[a-z0-9_-]{1,60}$/i.test(error.name || "") ? error.name : "Error";
  const code = Number(error.$metadata?.httpStatusCode);
  return code ? `${name} (HTTP ${code})` : name;
}
function report(name, rows) {
  const target = path.join(root, name);
  fs.writeFileSync(target + ".tmp", JSON.stringify(rows, null, 2) + "\n");
  fs.renameSync(target + ".tmp", target);
}
function disposition(row) {
  const extension = row.kind === "pdf" ? ".pdf" : path.extname(row.key);
  const name = row.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 110) || "Book";
  const ascii = name.replace(/[^\x20-\x7e]/g, "").trim() || "Book";
  const utf8 = encodeURIComponent(name + extension).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16));
  return `attachment; filename="${ascii}${extension}"; filename*=UTF-8''${utf8}`;
}
async function send(command, timeout = 15000) {
  return client.send(command, { abortSignal: AbortSignal.timeout(timeout) });
}
async function retry(work, attempts = 4) {
  for (let n = 0; ; n++) {
    try { return await work(); }
    catch (error) {
      const code = error.$metadata?.httpStatusCode;
      if (n + 1 === attempts || (code >= 400 && code < 500 && ![408, 429].includes(code))) throw error;
      await delay(800 * 2 ** n);
    }
  }
}
async function mapLimited(rows, concurrency, run) {
  let cursor = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (cursor < rows.length) {
      const index = cursor++;
      await run(rows[index], index);
    }
  }));
}
function inventory() {
  const data = require("./r2-inventory.json");
  assert.equal(data.failures.length, 0, "Resolve audit failures before continuing.");
  assert.equal(data.records.length, 222, "Expected 209 reader PDFs and 13 originals.");
  assert.equal(new Set(data.records.map(row => row.key)).size, data.records.length, "Duplicate object key.");
  for (const row of data.records) {
    assert.match(row.key, /^(?:books\/[a-f\d]{20}\.pdf|originals\/[a-f\d]{20}\.djvu?)$/);
    assert.match(row.sha256, /^[a-f\d]{64}$/);
  }
  return data.records;
}

async function putFile(input, row) {
  const partSize = 8 * 1024 * 1024;
  if (row.bytes <= partSize) {
    const body = await fs.promises.readFile(row.path);
    assert.equal(body.length, row.bytes, "File changed after the inventory.");
    await send(new PutObjectCommand({ ...input, Body: body, ContentLength: body.length }), 90000);
    return;
  }

  const object = { ...bucket, Key: row.key };
  const { UploadId } = await send(new CreateMultipartUploadCommand(input));
  const upload = { ...object, UploadId };
  const parts = [];
  try {
    const file = await fs.promises.open(row.path);
    try {
      for (let offset = 0; offset < row.bytes; offset += partSize) {
        const PartNumber = parts.length + 1;
        const body = Buffer.allocUnsafe(Math.min(partSize, row.bytes - offset));
        const { bytesRead } = await file.read(body, 0, body.length, offset);
        assert.equal(bytesRead, body.length, "File changed after the inventory.");
        const { ETag } = await retry(() => send(new UploadPartCommand({
          ...upload, PartNumber, Body: body, ContentLength: body.length,
        }), 90000));
        parts.push({ PartNumber, ETag });
      }
    } finally {
      await file.close();
    }
    await send(new CompleteMultipartUploadCommand({ ...upload, MultipartUpload: { Parts: parts } }), 90000);
  } catch (error) {
    try { await send(new AbortMultipartUploadCommand(upload)); }
    catch (cleanup) { console.error(`Multipart cleanup failed for ${row.key}: ${safeError(cleanup)}.`); }
    throw error;
  }
}

async function upload() {
  const rows = inventory().sort((a, b) => b.bytes - a.bytes);
  const results = [];
  await mapLimited(rows, 12, async (row) => {
    const { title, key, bytes, sha256 } = row;
    const input = { ...bucket, Key: key };
    const matches = (head) => head?.ContentLength === bytes && head.Metadata?.sha256 === sha256;
    let status, error;
    try {
      status = await retry(async () => {
        let prior;
        try { prior = await send(new HeadObjectCommand(input)); }
        catch (err) { if (err.$metadata?.httpStatusCode !== 404) throw err; }
        if (matches(prior)) return "already present";
        const stat = fs.statSync(row.path);
        if (stat.size !== bytes) throw Error("The input size changed after the audit.");
        await putFile({
          ...input,
          ContentType: row.kind === "pdf" ? "application/pdf" : "image/vnd.djvu",
          ContentDisposition: disposition(row), CacheControl: "public, max-age=86400",
          Metadata: { sha256 },
        }, row);
        if (!matches(await send(new HeadObjectCommand(input)))) throw Error("Object verification failed.");
        return "uploaded";
      });
    } catch (err) { status = "failed"; error = safeError(err); }
    results.push({ title, key, bytes, sha256, status, error });
    report("r2-upload-manifest.json", results);
    if (results.length % 10 === 0 || status === "failed" || results.length === rows.length) {
      console.log(`Upload checks: ${results.length}/${rows.length}, failures: ${results.filter(item => item.status === "failed").length}.`);
    }
  });
  if (results.some(row => row.status === "failed")) process.exitCode = 1;
}

async function cors() {
  const rule = {
    ID: "yermas-library-reader",
    AllowedOrigins: origins, AllowedMethods: ["GET", "HEAD"], AllowedHeaders: ["Range"],
    ExposeHeaders: ["Accept-Ranges", "Content-Range", "Content-Length", "Content-Disposition", "ETag"],
    MaxAgeSeconds: 3600,
  };
  let rules = [];
  try { rules = (await send(new GetBucketCorsCommand(bucket))).CORSRules || []; }
  catch (err) { if (err.$metadata?.httpStatusCode !== 404) throw err; }
  const prior = rules.find(item => item.ID === rule.ID);
  if (!prior || Object.keys(rule).some(key => JSON.stringify(prior[key]) !== JSON.stringify(rule[key]))) {
    rules = [rule, ...rules.filter(item => item.ID !== rule.ID)];
    await send(new PutBucketCorsCommand({ ...bucket, CORSConfiguration: { CORSRules: rules } }));
  }
  const configured = (await send(new GetBucketCorsCommand(bucket))).CORSRules || [];
  assert(configured.some(item => item.ID === rule.ID && origins.every(origin => item.AllowedOrigins.includes(origin))));
  console.log("Verified bucket CORS policy for both site domains.");
}

async function get(url, options) {
  return fetch(url, { redirect: "error", signal: AbortSignal.timeout(25000), ...options });
}
async function verify() {
  const rows = inventory();
  const results = new Array(rows.length);
  await mapLimited(rows, 12, async (row, index) => {
    const { title, key, bytes } = row;
    const url = new URL(key, base);
    try {
      const record = await retry(async () => {
        const head = await get(url, { method: "HEAD", headers: { Origin: origins[0] } });
        if (head.status === 429 || head.status >= 500) throw Error("Retryable status");
        const status = head.status;
        const size = Number(head.headers.get("content-length"));
        const acceptRanges = head.headers.get("accept-ranges");
        const attachment = head.headers.get("content-disposition") === disposition(row);
        const range = await get(url, { headers: { Range: "bytes=0-1023", Origin: origins[0] } });
        if (range.status !== 206) {
          await range.body?.cancel();
          if (range.status === 429 || range.status >= 500) throw Error("Retryable status");
          return { status, size, acceptRanges, rangeStatus: range.status, ok: false };
        }
        const part = Buffer.from(await range.arrayBuffer());
        const contentRange = range.headers.get("content-range");
        const corsOK = range.headers.get("access-control-allow-origin") === origins[0]
          && ["content-range", "content-length", "accept-ranges"].every(header => range.headers.get("access-control-expose-headers")?.toLowerCase().includes(header));
        return { status, size, acceptRanges, rangeStatus: range.status, contentRange, corsOK, attachment,
          ok: status === 200 && size === bytes && acceptRanges === "bytes" && contentRange === `bytes 0-1023/${bytes}`
            && part.length === 1024 && corsOK && attachment && (!key.endsWith(".pdf") || part.includes("%PDF-")) };
      });
      results[index] = { title, key, expectedSize: bytes, ...record };
    } catch (err) { results[index] = { title, key, expectedSize: bytes, ok: false, error: safeError(err) }; }
  });
  report("r2-http-verification.json", results);
  const failed = results.filter(row => !row.ok);
  console.log(`Verified public HTTP, range, size and CORS: ${results.length - failed.length}/${results.length} objects.`);
  for (const row of failed) console.log(`Failed: ${row.title} — ${row.status ?? row.error}, range ${row.rangeStatus ?? "unavailable"}. `);
  if (failed.length) process.exitCode = 1;
}

async function main() {
  await send(new ListObjectsV2Command({ ...bucket, MaxKeys: 1 }));
  const action = { upload, cors, verify }[process.argv[2]];
  if (!action) throw Error("Pass upload, cors or verify.");
  await action();
}
main().catch(error => {
  console.error(`R2 operation failed: ${safeError(error)}.`);
  process.exitCode = 1;
}).finally(() => client.destroy());
