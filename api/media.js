const { GetObjectCommand, HeadObjectCommand } = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const { bucketClient, objectKey } = require("../storage.cjs");
const manifest = require("../release/collection.json");
const books = new Map(require("../release/library.json").map(book => [book.id, book.title]));
const ids = new Set(manifest.map(book => book.id));

module.exports = async (req, res) => {
  res.setHeader("Cache-Control","private, no-store");
  if (process.env.LIBRARY_MEDIA_READY !== "1") return res.status(404).end();
  if (!["GET","HEAD"].includes(req.method)) { res.setHeader("Allow","GET, HEAD"); return res.status(405).end(); }
  const {id,kind} = req.query;
  if (!ids.has(id) || !["download","pdf","cover","first"].includes(kind)) return res.status(404).end();
  try {
    const {bucket,client} = bucketClient();
    const input = {Bucket:bucket, Key:objectKey(id,kind)};
    if (kind === "download") {
      const title = (books.get(id) || "Book").replace(/[<>:"/\\|?*\x00-\x1f]/g," ").slice(0,100);
      const filename = encodeURIComponent(title + ".pdf").replace(/['()*]/g, ch => "%" + ch.charCodeAt(0).toString(16));
      input.ResponseContentDisposition = `attachment; filename="book.pdf"; filename*=UTF-8''${filename}`;
    }
    const command = req.method === "HEAD" ? new HeadObjectCommand(input) : new GetObjectCommand(input);
    const redirect = await getSignedUrl(client,command,{expiresIn:120});
    res.setHeader("Location",redirect);
    return res.status(307).end();
  } catch { return res.status(503).end("Private media is temporarily unavailable."); }
};
