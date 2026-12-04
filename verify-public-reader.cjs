"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const puppeteer = require("puppeteer");

const retryDownloads = process.argv.includes("--retry-downloads");
const base = process.argv.slice(2).find(value => !value.startsWith("--")) || "https://yermas-library.vercel.app";
const resultsFile = path.join(__dirname, "r2-browser-verification.json");
const { records } = require("./r2-inventory.json");
const pdfs = records.filter(row => row.kind === "pdf");
const idOf = row => path.basename(row.key).split(".")[0];
const converted = new Set(records.filter(row => row.kind === "djvu").map(idOf));
const largest = [...pdfs].sort((a, b) => b.bytes - a.bytes).slice(0, 3);
const smallest = [...pdfs].sort((a, b) => a.bytes - b.bytes);
const russian = smallest.filter(row => /\p{Script=Cyrillic}/u.test(row.title) && !largest.includes(row)).slice(0, 3);
const conversions = smallest.filter(row => converted.has(idOf(row)) && ![...largest, ...russian].includes(row)).slice(0, 3);
const rest = smallest.filter(row => ![...largest, ...russian, ...conversions].includes(row)).slice(0, 6);
const selected = [...largest, ...russian, ...conversions, ...rest];
assert.equal(selected.length, 15);
assert.equal(russian.length, 3);
assert.equal(conversions.length, 3);
const downloads = new Set([russian[0], conversions[0], ...rest.slice(0, 3)]);
const viewports = [{ width: 375, height: 812 }, { width: 820, height: 1180 }, { width: 1280, height: 900 }];
const redact = message => String(message).replace(/https?:\/\/[^\s"'<>]+/gi, "[URL]");

async function sha256(file) {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function checkDownload(browser, context, page, downloadPath, row) {
  const session = await browser.target().createCDPSession();
  let timer;
  try {
    await session.send("Browser.setDownloadBehavior", {
      behavior: "allowAndName", browserContextId: context.id, downloadPath, eventsEnabled: true,
    });
    const download = new Promise((resolve, reject) => {
      let details;
      timer = setTimeout(() => reject(Error("Download timed out")), 120000);
      session.on("Browser.downloadWillBegin", event => { if (event.url.endsWith(`/${row.key}`)) details = event; });
      session.on("Browser.downloadProgress", event => {
        if (details?.guid !== event.guid) return;
        if (event.state === "completed") resolve(details);
        else if (event.state === "canceled") reject(Error("Chrome canceled the download"));
      });
    });
    const [{ guid, suggestedFilename: filename }] = await Promise.all([download, page.click("#download-book")]);
    const file = path.join(downloadPath, guid);
    const byteCount = fs.statSync(file).size;
    const hash = await sha256(file);
    assert.equal(byteCount, row.bytes);
    assert.equal(hash, row.sha256);
    const cleanTitle = row.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 110) || "Book";
    assert.equal(filename.normalize(), `${cleanTitle}.pdf`.normalize());
    return { filename, bytes: byteCount, sha256: hash };
  } finally {
    clearTimeout(timer);
    await session.detach();
  }
}

async function checkBook(browser, row, index) {
  const viewport = viewports[index % viewports.length];
  const result = { title: row.title, key: row.key, viewport, rangeResponses: 0, consoleErrors: [] };
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const id = idOf(row);
  const reader = `${base}/read.html?id=${id}`;
  try {
    await page.setViewport({ ...viewport, isMobile: viewport.width !== 1280, hasTouch: viewport.width !== 1280 });
    page.on("console", msg => { if (msg.type() === "error") result.consoleErrors.push(redact(msg.text())); });
    page.on("pageerror", error => result.consoleErrors.push(redact(error.message)));
    page.on("response", response => {
      if (response.url().endsWith(`/${row.key}`) && response.status() === 206) result.rangeResponses++;
    });
    const start = Date.now();
    await page.goto(reader, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForSelector('.scroll-page[data-page="1"] canvas', { visible: true, timeout: largest.includes(row) ? 240000 : 95000 });
    assert.equal(await page.$eval("#book-title", element => element.textContent), row.title);
    assert.equal(await page.$$("iframe, embed").then(elements => elements.length), 0);
    result.opened = true;
    result.firstPageMs = Date.now() - start;
    result.windowWidth = await page.evaluate(() => window.innerWidth);
    assert.equal(result.windowWidth, viewport.width);
    if (largest.includes(row)) assert(result.rangeResponses > 0, "No HTTP 206 seen in reader for large PDF");
    if (index === selected.length - 1) {
      await page.click("#save-book");
      await page.click("#next");
      await page.waitForFunction(book => JSON.parse(localStorage.getItem("student-library.progress"))[book]?.page === 2, {}, id);
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => !document.querySelector("#page-number").disabled && document.querySelector("#page-number").value === "2");
      assert.equal(await page.$eval("#save-book", element => element.getAttribute("aria-pressed")), "true");
      result.restoredPage = 2;
      result.savedBookRestored = true;
    }
    result.ok = !result.consoleErrors.length;
  } catch (error) {
    result.error = redact(error.message);
    result.ok = false;
  } finally {
    await context.close();
  }
  return result;
}

function launch() {
  return puppeteer.launch({ headless: true, executablePath: process.env.CHROME_BIN || undefined });
}

async function checkOpenings() {
  const browser = await launch();
  const results = new Array(selected.length);
  const run = async index => {
    results[index] = await checkBook(browser, selected[index], index);
    console.log(`${results[index].ok ? "PASS" : "FAIL"} reader ${results[index].viewport.width}px — ${results[index].title}`);
  };
  try {
    for (let index = 0; index < largest.length; index++) await run(index);
    await Promise.all(viewports.map(async (_, lane) => {
      for (let index = largest.length + lane; index < selected.length; index += viewports.length) await run(index);
    }));
    return results;
  } finally {
    await browser.close();
  }
}

async function checkDownloadInFreshBrowser(row, viewport) {
  const temp = fs.realpathSync(os.tmpdir());
  const directory = fs.mkdtempSync(path.join(temp, "yerma-download-"));
  const browser = await launch();
  try {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ ...viewport, isMobile: viewport.width !== 1280, hasTouch: viewport.width !== 1280 });
    await page.goto(`${base}/read.html?id=${idOf(row)}`, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForSelector('.scroll-page[data-page="1"] canvas', { visible: true, timeout: 95000 });
    return await checkDownload(browser, context, page, directory, row);
  } finally {
    await browser.close();
    if (path.dirname(fs.realpathSync(directory)) === temp) fs.rmSync(directory, { recursive: true, force: true });
  }
}

async function main() {
  const results = retryDownloads ? JSON.parse(fs.readFileSync(resultsFile, "utf8")) : await checkOpenings();
  assert.deepEqual(results.map(row => row.key), selected.map(row => row.key));
  for (const row of downloads) {
    const result = results.find(item => item.key === row.key);
    try {
      result.download = await checkDownloadInFreshBrowser(row, result.viewport);
      if (result.error === "Chrome canceled the download") delete result.error;
      delete result.downloadError;
      result.ok = result.opened && !result.error && !result.consoleErrors.length;
      console.log(`PASS download — ${row.title}`);
    } catch (error) {
      result.downloadError = redact(error.message);
      result.ok = false;
      console.log(`FAIL download — ${row.title} — ${result.downloadError}`);
    }
    fs.writeFileSync(resultsFile, JSON.stringify(results, null, 2) + "\n");
  }
  if (results.some(row => !row.ok)) process.exitCode = 1;
}

main().catch(error => { console.error(redact(error.message)); process.exitCode = 1; });
