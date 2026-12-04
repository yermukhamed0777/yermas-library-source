"use strict";

const fs = require("node:fs");
const path = require("node:path");

const output = path.join(__dirname, "dist");
const release = path.join(__dirname, "release");
const index = path.join(release, "catalog.json");
if (!fs.existsSync(index)) throw new Error("Add the public edition catalog at release/catalog.json before deploying.");
const books = JSON.parse(fs.readFileSync(index, "utf8"));
if (!Array.isArray(books)) throw new Error("Invalid hosted edition catalog.");
const library = JSON.parse(fs.readFileSync(path.join(release, "library.json"), "utf8"));
if (!Array.isArray(library)) throw new Error("Invalid library catalog.");
const files = JSON.parse(fs.readFileSync(path.join(release, "collection.json"), "utf8"));
const sizes = new Map(files.map(({ id, bytes }) => [id, bytes]));
if (sizes.size !== files.length || sizes.size !== library.length) throw new Error("File inventory and library catalog differ.");
const catalog = new Map();
let mediaBase;
if (library.length) {
  try {
    mediaBase = new URL(process.env.R2_PUBLIC_BASE_URL);
  } catch {
    throw new Error("Configure R2_PUBLIC_BASE_URL before building a populated catalog.");
  }
  if (mediaBase.protocol !== "https:" || mediaBase.username || mediaBase.password || mediaBase.search || mediaBase.hash) {
    throw new Error("R2_PUBLIC_BASE_URL must be an HTTPS URL without credentials, query or fragment.");
  }
  if (!mediaBase.pathname.endsWith("/")) mediaBase.pathname += "/";
}
for (const book of library) {
  if (!/^[a-f\d]{20}$/.test(book.id) || catalog.has(book.id) || !book.title) {
    throw new Error(`Invalid library entry: ${book.id}`);
  }
  const { id, title, creator, subject, topic, year, pages, featured, description, contents, contentsSource,
    sourceUrl, sourceLabel, fact, factSource, factChecked, factStatus } = book;
  if (sourceUrl && new URL(sourceUrl).protocol !== "https:") throw new Error(`Invalid source for ${id}.`);
  if (fact && (!factSource || new URL(factSource).protocol !== "https:" || !/^\d{4}-\d{2}-\d{2}$/.test(factChecked))) {
    throw new Error(`Missing verified fact evidence for ${id}.`);
  }
  const pdfBytes = sizes.get(id);
  if (!Number.isSafeInteger(pdfBytes) || pdfBytes <= 0) throw new Error(`Missing inventoried file size for ${id}.`);
  const pdfUrl = new URL(`books/${id}.pdf`, mediaBase).href;
  catalog.set(id, { id, title, creator, subject, topic, year, pages, featured, description, contents,
    contentsSource, sourceUrl, sourceLabel, fact, factSource, factChecked, factStatus,
    pdfBytes, pdfUrl, downloadUrl: pdfUrl, catalogOnly: false });
}

const ids = new Set();
for (const book of books) {
  if (!catalog.has(book.id) || ids.has(book.id) || !book.title || !book.license) {
    throw new Error(`Invalid public catalog entry: ${book.id}`);
  }
  ids.add(book.id);
  for (const url of [book.sourceUrl, book.licenseUrl]) {
    if (!url || new URL(url).protocol !== "https:") throw new Error(`Missing source or license URL for ${book.id}.`);
  }
  if (!fs.lstatSync(path.join(release, "covers", `${book.id}.webp`)).isFile()) {
    throw new Error(`Missing release cover: ${book.id}`);
  }
}

if (fs.existsSync(output)) {
  if (fs.realpathSync(output) !== path.join(fs.realpathSync(__dirname), "dist")) {
    throw new Error("The build output resolves outside the project.");
  }
  fs.rmSync(output, { recursive: true });
}
fs.mkdirSync(path.join(output, "covers"), { recursive: true });
for (const name of ["index.html", "library.html", "book.html", "read.html", "shared.js", "app.js", "book.js",
  "home.js", "home.css", "room-tools.js", "personal.js", "reader.js", "reader-search.js", "styles.css", "favicon.png", "hero.webp", "robots.txt", "vendor"]) {
  fs.cpSync(path.join(__dirname, "site", name), path.join(output, name), { recursive: true });
}
for (const { id, title, creator, subject, topic, year, pages, featured, description, contents,
  contentsSource, license, licenseUrl, sourceUrl } of books) {
  const name = `${id}.webp`;
  fs.copyFileSync(path.join(release, "covers", name), path.join(output, "covers", name));
  catalog.set(id, { ...catalog.get(id), id, title, creator, subject, topic, year, pages, featured, description, contents,
    contentsSource, cover: `/covers/${id}.webp`, firstPage: `/covers/${id}.webp`, license, licenseUrl, sourceUrl });
}
fs.writeFileSync(path.join(output, "catalog.json"), JSON.stringify([...catalog.values()]));
console.log(`Built the library with ${catalog.size} reader links.`);
