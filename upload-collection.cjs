"use strict";
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { pipeline } = require("node:stream/promises");
const path = require("node:path");
const { HeadObjectCommand, PutObjectCommand } = require("@aws-sdk/client-s3");
const { bucketClient, objectKey } = require("./storage.cjs");
const catalog = require("./catalog.json");
const manifest = require("./release/collection.json");

async function main() {
  if (manifest.length !== catalog.length) throw new Error("Audit the full collection before upload.");
  const {bucket,client} = bucketClient();
  const library = fs.realpathSync(path.join(__dirname,"..","Literature of an Engineer"));
  const byId = new Map(manifest.map(book => [book.id,book]));
  let complete = 0;
  const queue = catalog.slice();
  await Promise.all(Array.from({length:3},async () => {
    while (queue.length) {
      const book = queue.shift();
      const pdf = fs.realpathSync(path.join(library,book.file));
      if (!pdf.startsWith(library + path.sep)) throw new Error("PDF outside the archive.");
      for (const [kind,filename] of [["pdf",pdf],["cover",path.join(__dirname,"site","covers",book.id+".webp")],
        ["first",path.join(__dirname,"site","first-pages",book.id+".webp")]]) {
        const size = fs.statSync(filename).size;
        const hash = createHash("sha256");
        await pipeline(fs.createReadStream(filename),hash);
        const digest = hash.digest("hex");
        if (kind === "pdf" && (byId.get(book.id)?.sha256 !== digest || byId.get(book.id)?.bytes !== size)) {
          throw new Error(`Local copy changed since the audit: ${book.title}`);
        }
        const input = {Bucket:bucket,Key:objectKey(book.id,kind)};
        let prior;
        try { prior=await client.send(new HeadObjectCommand(input)); }
        catch (error) { if (error.$metadata?.httpStatusCode !== 404) throw error; }
        if (prior?.ContentLength === size && prior.Metadata?.sha256 === digest) continue;
        await client.send(new PutObjectCommand({...input,Body:fs.createReadStream(filename),ContentLength:size,
          ContentType:kind === "pdf" ? "application/pdf" : "image/webp",CacheControl:"private, no-store",Metadata:{sha256:digest}}));
        const stored=await client.send(new HeadObjectCommand(input));
        if (stored.ContentLength !== size || stored.Metadata?.sha256 !== digest) throw new Error("Stored file metadata did not match.");
      }
      console.log(`Verified private objects for ${++complete} of ${catalog.length} books.`);
    }
  }));
}
main().catch(error => {
  console.error(error.name === "Error" ? error.message : `R2 operation failed (${error.name}, HTTP ${error.$metadata?.httpStatusCode || "unknown"}).`);
  process.exitCode=1;
});
