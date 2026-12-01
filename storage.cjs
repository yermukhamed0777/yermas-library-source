const { S3Client } = require("@aws-sdk/client-s3");

function bucketClient() {
  const { R2_ENDPOINT: endpoint, R2_ACCESS_KEY_ID: accessKeyId, R2_SECRET_ACCESS_KEY: secretAccessKey, R2_BUCKET: bucket } = process.env;
  if (!bucket || !accessKeyId || !secretAccessKey || !/^https:\/\/[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(endpoint || "")) {
    throw new Error("Private R2 configuration is missing or invalid.");
  }
  return { bucket, client:new S3Client({endpoint, region:"auto", credentials:{accessKeyId,secretAccessKey},
    requestChecksumCalculation:"WHEN_REQUIRED", responseChecksumValidation:"WHEN_REQUIRED", forcePathStyle:true}) };
}

function objectKey(id, kind) {
  if (!/^[a-f0-9]{20}$/.test(id)) throw new Error("Invalid book ID.");
  return kind === "pdf" || kind === "download" ? `books/${id}.pdf` : `${kind}/${id}.webp`;
}
module.exports = { bucketClient, objectKey };
