"use strict";

const { createHash } = require("node:crypto");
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
const catalog = new Map();
const privateMedia = process.env.LIBRARY_MEDIA_READY === "1";
if (privateMedia && !["R2_ENDPOINT","R2_BUCKET","R2_ACCESS_KEY_ID","R2_SECRET_ACCESS_KEY"].every(key => process.env[key])) {
  throw new Error("Configure all private bucket credentials before enabling remote media.");
}
const collection = privateMedia ? JSON.parse(fs.readFileSync(path.join(release, "collection.json"), "utf8")) : [];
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
  catalog.set(id, { id, title, creator, subject, topic, year, pages, featured, description, contents,
    contentsSource, sourceUrl, sourceLabel, fact, factSource, factChecked, factStatus, catalogOnly: true });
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
  const pdf = path.join(release, "books", `${book.id}.pdf`);
  if (fs.lstatSync(pdf).isSymbolicLink()) throw new Error(`PDF must be in the release directory: ${book.id}`);
  const hash = createHash("sha256").update(fs.readFileSync(pdf)).digest("hex");
  if (hash !== book.sha256) throw new Error(`PDF does not match the licensed edition: ${book.id}`);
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
for (const folder of ["books", "covers"]) fs.mkdirSync(path.join(output, folder), { recursive: true });
for (const name of ["index.html", "library.html", "book.html", "read.html", "shared.js", "app.js", "book.js",
  "home.js", "home.css", "room-tools.js", "personal.js", "reader.js", "reader-search.js", "styles.css", "favicon.png", "hero.webp", "vendor"]) {
  fs.cpSync(path.join(__dirname, "site", name), path.join(output, name), { recursive: true });
}
for (const { id, title, creator, subject, topic, year, pages, featured, description, contents,
  contentsSource, license, licenseUrl, sourceUrl } of books) {
  for (const [folder, extension] of [["books", "pdf"], ["covers", "webp"]]) {
    const name = `${id}.${extension}`;
    fs.copyFileSync(path.join(release, folder, name), path.join(output, folder, name));
  }
  catalog.set(id, { ...catalog.get(id), id, title, creator, subject, topic, year, pages, featured, description, contents,
    contentsSource, cover: `/covers/${id}.webp`, firstPage: `/covers/${id}.webp`, pdfUrl: `/books/${id}.pdf`, license, licenseUrl, sourceUrl, catalogOnly: false });
}
if (privateMedia) {
  const ids = new Set(collection.map(record => record.id));
  if (ids.size !== catalog.size || [...catalog.keys()].some(id => !ids.has(id))) throw new Error("Private media manifest and catalog differ.");
  for (const [id, book] of catalog) {
    const route = (kind) => `/api/media?id=${id}&kind=${kind}`;
    catalog.set(id,{...book,cover:route("cover"),firstPage:route("first"),pdfUrl:route("pdf"),downloadUrl:route("download"),catalogOnly:false});
  }
}
fs.writeFileSync(path.join(output, "catalog.json"), JSON.stringify([...catalog.values()]));
console.log(`Built the library with ${catalog.size} entries and ${privateMedia ? catalog.size : ids.size} readable PDFs.`);
