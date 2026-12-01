"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { pipeline } = require("node:stream");

const root = fs.realpathSync(path.join(__dirname, "site"));
const library = fs.realpathSync(path.join(__dirname, "..", "Literature of an Engineer"));
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, "catalog.json"), "utf8"));
const byId = new Map(catalog.map((book) => [book.id, book.file]));
const publicIndex = path.join(__dirname, "release", "library.json");
const facts = new Map(fs.existsSync(publicIndex) ? JSON.parse(fs.readFileSync(publicIndex, "utf8"))
  .map(({ id, fact, factSource, factChecked, factStatus }) => [id, { fact, factSource, factChecked, factStatus }]) : []);
const listing = JSON.stringify(catalog.map(({ file, ...book }) => ({
  ...book, ...facts.get(book.id), firstPage: `/first-pages/${book.id}.webp`,
})));
const types = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "application/javascript", ".mjs": "application/javascript",
  ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg",
  ".pdf": "application/pdf", ".wasm": "application/wasm", ".woff2": "font/woff2",
};

function locate(folder, name) {
  const candidate = path.resolve(folder, name);
  if (!candidate.startsWith(folder + path.sep)) return null;
  const real = fs.realpathSync(candidate);
  return real.startsWith(folder + path.sep) && fs.statSync(real).isFile() ? real : null;
}

function sendFile(request, response, file, isBook, download) {
  const size = fs.statSync(file).size;
  const headers = { "Content-Type": types[path.extname(file).toLowerCase()] || "application/octet-stream" };
  const range = request.headers.range;
  let start = 0;
  let end = size - 1;
  if (isBook) {
    headers["Accept-Ranges"] = "bytes";
    const filename = encodeURIComponent(path.basename(file)).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
    headers["Content-Disposition"] = download ? `attachment; filename="book.pdf"; filename*=UTF-8''${filename}` : "inline";
  }
  if (isBook && range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match && match[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else if (match && Number(match[2]) > 0) {
      start = Math.max(0, size - Number(match[2]));
    } else {
      start = size;
    }
    if (start > end) {
      response.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
      return;
    }
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }
  headers["Content-Length"] = Math.max(0, end - start + 1);
  response.writeHead(isBook && range ? 206 : 200, headers);
  if (request.method === "HEAD" || size === 0) response.end();
  else pipeline(fs.createReadStream(file, { start, end }), response, () => {});
}

const port = Number(process.env.LIBRARY_PORT || 8766);
const server = http.createServer((request, response) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (request.headers.host !== `127.0.0.1:${port}` && request.headers.host !== `localhost:${port}`) {
    response.writeHead(403).end();
    return;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  try {
    const url = new URL(request.url, `http://127.0.0.1:${port}`);
    if (url.pathname === "/api/books" || url.pathname === "/catalog.json") {
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      response.end(request.method === "HEAD" ? undefined : listing);
      return;
    }
    const relative = decodeURIComponent(url.pathname.slice(1));
    const download = relative.startsWith("download/");
    const isBook = download || relative.startsWith("books/");
    const name = isBook ? byId.get(relative.slice(relative.indexOf("/") + 1)) : (relative || "index.html");
    const file = name && locate(isBook ? library : root, name);
    if (file) sendFile(request, response, file, isBook, download);
    else response.writeHead(404).end("Resource not found.");
  } catch (error) {
    if (response.headersSent) response.destroy();
    else response.writeHead(error.code === "ENOENT" ? 404 : 400).end("Resource unavailable.");
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Yerma's Library: http://127.0.0.1:${port}/`);
});
