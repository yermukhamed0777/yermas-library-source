import { node, progress, progressKey, read, savedBooks, savedKey, write } from "/shared.js";

const key = "yermas-library.personal.v1";
const defaults = { brightness: 55, textSize: "normal", easyFont: false, contrast: false, games: true };
const stored = read(key, {});
export const personal = { settings: { ...defaults, ...stored.settings }, books: stored.books || {} };

function persist() { write(key, personal); }
function applyPreferences() {
  const html = document.documentElement;
  html.dataset.readingSize = personal.settings.textSize;
  html.dataset.readingFont = personal.settings.easyFont ? "easy" : "standard";
  html.dataset.readingContrast = personal.settings.contrast ? "on" : "off";
  html.style.setProperty("--lantern-level", personal.settings.brightness / 100);
}
applyPreferences();

export function setPreference(setting, value) {
  personal.settings[setting] = value;
  applyPreferences();
  persist();
}

export function bookProgress(id) { return personal.books[id]; }
function entry(id) {
  return personal.books[id] ||= { marked: [], pages: [], notes: {}, open: 0, discovered: false };
}
export function recordOpen(id, page) {
  const item = entry(id);
  let changed = false;
  if (!item.open) { item.open = Date.now(); changed = true; }
  if (Number.isInteger(page) && page > 0 && !item.pages.includes(page)) { item.pages.push(page); changed = true; }
  if (changed) persist();
}
export function isGold(book) {
  const item = bookProgress(book.id);
  return Boolean(item?.finished || item?.pages.length >= Math.min(24, Math.max(2, Math.ceil(book.pages / 3))));
}
export function markFinished(id) { entry(id).finished = true; persist(); }
export function discover(id) { entry(id).discovered = true; persist(); }
export function hasBookmark(id, page) { return Boolean(bookProgress(id)?.marked.includes(page)); }
export function toggleBookmark(id, page) {
  const item = entry(id);
  const index = item.marked.indexOf(page);
  if (index < 0) item.marked.push(page); else item.marked.splice(index, 1);
  persist();
}
export function pageNote(id, page) { return bookProgress(id)?.notes[page] || ""; }
export function storeNote(id, page, text) {
  const item = entry(id);
  const clean = text.trim().slice(0, 400);
  if (clean) item.notes[page] = clean; else delete item.notes[page];
  persist();
}

function validId(id) { return /^[0-9a-f]{20}$/.test(id); }
function validPage(page) { return Number.isInteger(page) && page >= 1 && page <= 50000; }
export function exportProgress() {
  const backup = { version: 1, settings: personal.settings, books: personal.books, saved: [...savedBooks], resume: progress };
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
  const download = node("a");
  download.href = url;
  download.download = "yermas-library-progress.json";
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
export async function importProgress(file) {
  if (!file || file.size > 8_000_000) throw new Error("Choose a library backup smaller than 8 MB.");
  const backup = JSON.parse(await file.text());
  if (backup?.version !== 1 || !Array.isArray(backup.saved) || !backup.books || !backup.resume) {
    throw new Error("Choose an exported Yerma’s Library backup.");
  }
  for (const id of backup.saved) if (validId(id)) savedBooks.add(id);
  for (const [id, resume] of Object.entries(backup.resume)) {
    if (validId(id) && validPage(resume?.page) && Number.isFinite(resume.date) && (!progress[id] || resume.date > progress[id].date)) {
      progress[id] = { page: resume.page, date: resume.date };
    }
  }
  for (const [id, item] of Object.entries(backup.books)) {
    if (!validId(id) || !Array.isArray(item?.pages) || !Array.isArray(item.marked)) continue;
    const local = entry(id);
    local.open ||= Number.isFinite(item.open) && item.open > 0 ? item.open : 0;
    local.finished ||= item.finished === true;
    local.discovered ||= item.discovered === true;
    local.pages = [...new Set([...local.pages, ...item.pages.filter(validPage)])];
    local.marked = [...new Set([...local.marked, ...item.marked.filter(validPage)])];
    for (const [page, note] of Object.entries(item.notes || {})) {
      if (validPage(Number(page)) && typeof note === "string" && !local.notes[page]) local.notes[page] = note.slice(0, 400);
    }
  }
  const settings = backup.settings || {};
  if (Number.isFinite(settings.brightness)) personal.settings.brightness = Math.max(15, Math.min(100, settings.brightness));
  if (["normal", "large", "larger"].includes(settings.textSize)) personal.settings.textSize = settings.textSize;
  for (const name of ["easyFont", "contrast", "games"]) if (typeof settings[name] === "boolean") personal.settings[name] = settings[name];
  write(savedKey, [...savedBooks]);
  write(progressKey, progress);
  persist();
  applyPreferences();
}
