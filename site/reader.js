import { getDocument, GlobalWorkerOptions } from "/vendor/pdfjs/pdf.min.mjs";
import { bookFile, enableDownload, loadBooks, node, progress, savedBooks, storePage, toggleSaved } from "/shared.js";
import { setupReaderSearch } from "/reader-search.js";
import { bookProgress, hasBookmark, markFinished, pageNote, personal, recordOpen, storeNote, toggleBookmark } from "/personal.js";

const vendor = "/vendor/pdfjs/";
GlobalWorkerOptions.workerSrc = `${vendor}pdf.worker.min.mjs`;
const get = (id) => document.getElementById(id);
const stage = get("reader");
const stream = get("page-stream");
const sidebar = get("contents");
const thumbList = get("thumbnail-list");
const status = get("reader-status");
const pageInput = get("page-number");
const params = new URLSearchParams(location.search);
const bookId = params.get("id");
const frames = [];
const thumbnails = [];
const activeRenders = new Map();
const mounted = new Set();
const ratios = new Map();
const pageWidthLimit = 920;
const phone = matchMedia("(max-width: 680px)");
let pdf;
let activePage = 1;
let zoom = 1;
let defaultRatio = 1.35;
let pageWidth = 0;
let outlined = false;
let scrollFrame;
const noteDialog = get("reader-note");
let notePage;
function personalControls() {
  const marked = hasBookmark(bookId, activePage);
  get("ribbon-page").setAttribute("aria-pressed", String(marked));
  get("ribbon-page").textContent = marked ? "Remove bookmark" : "Bookmark page";
  get("note-page").textContent = pageNote(bookId, activePage) ? "Edit page note" : "Page note";
  get("finish-book").hidden = !personal.settings.games;
  get("finish-book").textContent = bookProgress(bookId)?.finished ? "★ Finished" : "Mark finished";
}
function showBookmarks() {
  const bookmarks = (bookProgress(bookId)?.marked || []).slice().sort((a,b) => a-b);
  get("reader-bookmarks").replaceChildren(...bookmarks.map((page) => {
    const button = node("button","button secondary",`Bookmark · page ${page}`);
    button.type = "button";
    button.addEventListener("click", () => goTo(page));
    return button;
  }));
}

function updateSave() {
  const saved = savedBooks.has(bookId);
  get("save-book").textContent = saved ? "Saved" : "Save book";
  get("save-book").setAttribute("aria-pressed", String(saved));
}

function setActive(page) {
  thumbnails[activePage - 1]?.removeAttribute("aria-current");
  const prior = activePage;
  activePage = page;
  const thumb = thumbnails[page - 1];
  thumb?.setAttribute("aria-current", "page");
  pageInput.value = page;
  get("previous").disabled = page <= 1;
  get("next").disabled = page >= pdf.numPages;
  get("reading-progress").value = page / pdf.numPages * 100;
  if (page !== prior || progress[bookId]?.page !== page) storePage(bookId, page);
  recordOpen(bookId, page);
  personalControls();
  if (params.has("page") && params.get("page") !== String(page)) {
    params.set("page", String(page));
    history.replaceState(null, "", `${location.pathname}?${params}${location.hash}`);
  }
  if (thumb && prior !== page && !sidebar.hidden && !thumbList.hidden) revealThumb(thumb);
}

function revealThumb(thumb) {
  const region = thumbList.getBoundingClientRect();
  const bounds = thumb.getBoundingClientRect();
  if (bounds.top < region.top || bounds.bottom > region.bottom) {
    thumbList.scrollTop += bounds.top - region.top - 16;
  }
}

function dispose(target) {
  const state = activeRenders.get(target);
  if (state?.task) state.task.cancel();
  activeRenders.delete(target);
  mounted.delete(target);
  target.replaceChildren();
}

async function paint(target, miniature) {
  if (activeRenders.has(target) || mounted.has(target)) return;
  const state = {};
  activeRenders.set(target, state);
  const number = Number(target.dataset.page);
  try {
    const page = await pdf.getPage(number);
    if (activeRenders.get(target) !== state) return;
    const natural = page.getViewport({ scale: 1 });
    const width = miniature ? Math.min(100, 135 * natural.width / natural.height) : pageWidth;
    const view = page.getViewport({ scale: width / natural.width });
    const pixels = Math.min(devicePixelRatio || 1, miniature ? 1 : 1.75);
    const canvas = node("canvas");
    canvas.setAttribute("aria-hidden", "true");
    canvas.width = Math.ceil(view.width * pixels);
    canvas.height = Math.ceil(view.height * pixels);
    canvas.style.width = `${view.width}px`;
    canvas.style.height = `${view.height}px`;
    if (!miniature) {
      ratios.set(number, natural.height / natural.width);
      target.style.height = `${view.height}px`;
    }
    state.task = page.render({ canvas, viewport: view, transform: pixels === 1 ? null : [pixels, 0, 0, pixels, 0, 0] });
    await state.task.promise;
    if (activeRenders.get(target) === state) {
      target.replaceChildren(canvas);
      mounted.add(target);
    }
  } catch (error) {
    if (error.name !== "RenderingCancelledException" && activeRenders.get(target) === state) {
      target.textContent = miniature ? "" : `Page ${number} could not be displayed.`;
    }
  } finally {
    if (activeRenders.get(target) === state) activeRenders.delete(target);
  }
}

function observe(root, mini) {
  return new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) paint(entry.target, mini);
      else dispose(entry.target);
    }
  }, { root, rootMargin: mini ? "180px 0px" : "700px 0px" });
}

const pagesObserver = observe(stage, false);
const thumbnailObserver = observe(thumbList, true);

function buildPages() {
  const pages = document.createDocumentFragment();
  const buttonList = document.createDocumentFragment();
  for (let number = 1; number <= pdf.numPages; number++) {
    const frame = node("div", "scroll-page");
    frame.dataset.page = number;
    frame.setAttribute("role", "img");
    frame.setAttribute("aria-label", `Page ${number} of ${pdf.numPages}`);
    frames.push(frame);
    pages.append(frame);

    const thumbnail = node("button", "thumbnail");
    thumbnail.type = "button";
    thumbnail.setAttribute("aria-label", `Go to page ${number}`);
    const preview = node("span", "thumbnail-picture");
    preview.dataset.page = number;
    thumbnail.append(preview, node("span", "thumbnail-label", String(number)));
    thumbnail.addEventListener("click", () => {
      if (phone.matches) showSidebar(false);
      goTo(number);
    });
    thumbnails.push(thumbnail);
    buttonList.append(thumbnail);
  }
  stream.append(pages);
  thumbList.append(buttonList);
  for (const frame of frames) pagesObserver.observe(frame);
  for (const thumb of thumbnails) thumbnailObserver.observe(thumb.firstElementChild);
}

function fitPages() {
  if (!frames.length) return;
  const fitted = Math.max(150, Math.min(stage.clientWidth - 28, pageWidthLimit));
  const width = Math.floor(fitted * zoom);
  if (width === pageWidth) return;
  const anchor = frames[activePage - 1];
  const relative = Math.min(1, Math.max(0, (stage.scrollTop - stream.offsetTop - anchor.offsetTop) / (anchor.offsetHeight || 1)));
  pageWidth = width;
  for (const frame of frames) {
    if (mounted.has(frame) || activeRenders.has(frame)) dispose(frame);
    frame.style.width = `${pageWidth}px`;
    frame.style.height = `${pageWidth * (ratios.get(Number(frame.dataset.page)) || defaultRatio)}px`;
  }
  stage.scrollTop = stream.offsetTop + anchor.offsetTop + relative * anchor.offsetHeight - 9;
  const region = stage.getBoundingClientRect();
  for (let index = Math.max(0, activePage - 3); index < Math.min(frames.length, activePage + 4); index++) {
    const frame = frames[index];
    const rect = frame.getBoundingClientRect();
    if (rect.top < region.bottom + 700 && rect.bottom > region.top - 700) paint(frame, false);
  }
}

function goTo(page) {
  if (!frames.length || !Number.isFinite(page)) return;
  const number = Math.max(1, Math.min(frames.length, Math.trunc(page)));
  setActive(number);
  stage.scrollTop = stream.offsetTop + frames[number - 1].offsetTop - 10;
}

function syncVisiblePage() {
  scrollFrame = null;
  const target = stage.scrollTop - stream.offsetTop + Math.min(stage.clientHeight * .2, 100);
  let low = 0;
  let high = frames.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (frames[middle].offsetTop + frames[middle].offsetHeight < target) low = middle + 1;
    else high = middle;
  }
  if (low + 1 !== activePage) setActive(low + 1);
}

function changeZoom(value) {
  zoom = Math.round(Math.max(.6, Math.min(2.4, value)) * 100) / 100;
  get("zoom-out").disabled = zoom <= .6;
  get("zoom-in").disabled = zoom >= 2.4;
  get("fit").textContent = zoom === 1 ? "Fit" : `${Math.round(zoom * 100)}%`;
  fitPages();
}

async function loadOutline() {
  outlined = true;
  const panel = get("outline");
  panel.textContent = "Loading contents…";
  try {
    const headings = await pdf.getOutline();
    panel.replaceChildren();
    if (!headings?.length) {
      panel.textContent = "This PDF has no clickable contents. Use the page thumbnails to navigate.";
      return;
    }
    function makeList(entries) {
      const list = node("ul", "outline-list");
      for (const entry of entries) {
        const item = node("li");
        if (entry.dest) {
          const button = node("button", "outline-entry", entry.title);
          button.type = "button";
          button.addEventListener("click", async () => {
            try {
              const destination = typeof entry.dest === "string" ? await pdf.getDestination(entry.dest) : entry.dest;
              const location = destination?.[0];
              if (location == null) return;
              const page = (typeof location === "number" ? location : await pdf.getPageIndex(location)) + 1;
              if (phone.matches) showSidebar(false);
              goTo(page);
            } catch {
              status.textContent = "That section could not be located. Choose a page to continue.";
              status.hidden = false;
            }
          });
          item.append(button);
        } else item.append(node("span", "outline-label", entry.title));
        if (entry.items.length) item.append(makeList(entry.items));
        list.append(item);
      }
      return list;
    }
    panel.append(makeList(headings));
  } catch { panel.textContent = "The table of contents could not be loaded."; }
}

function showSidebar(visible) {
  sidebar.hidden = !visible;
  get("sidebar-button").setAttribute("aria-expanded", String(visible));
  if (visible && !thumbList.hidden && thumbnails.length) revealThumb(thumbnails[activePage - 1]);
  fitPages();
}

function selectPanel(name) {
  for (const [key, panel] of [["pages", thumbList], ["outline", get("outline")], ["find", get("find-panel")]]) {
    get(`show-${key}`).setAttribute("aria-pressed", String(key === name));
    panel.hidden = key !== name;
  }
  if (name === "outline" && !outlined) loadOutline();
  if (name === "pages") revealThumb(thumbnails[activePage - 1]);
}

async function openBook() {
  const book = (await loadBooks()).find((record) => record.id === bookId);
  if (!book) throw new Error("Book not found");
  if (book.catalogOnly) {
    location.replace(`/book.html?id=${encodeURIComponent(bookId)}`);
    return;
  }
  document.title = `${book.title} · Yerma's Library`;
  get("book-title").textContent = book.title;
  get("book-creator").textContent = [book.creator, book.year].filter(Boolean).join(" · ");
  get("book-back").href = `/book.html?id=${encodeURIComponent(bookId)}`;
  enableDownload(get("download-book"), book);
  get("download-book").hidden = false;
  const chunkMiB = book.pdfBytes >= 96 * 1024 * 1024 ? 4 : 1;
  pdf = await getDocument({ url: bookFile(book), cMapUrl: `${vendor}cmaps/`, cMapPacked: true,
    standardFontDataUrl: `${vendor}standard_fonts/`, wasmUrl: `${vendor}wasm/`, iccUrl: `${vendor}iccs/`,
    rangeChunkSize: chunkMiB * 1024 * 1024, disableStream: true, disableAutoFetch: true, isEvalSupported: false }).promise;

  const example = await pdf.getPage(1);
  const bounds = example.getViewport({ scale: 1 });
  defaultRatio = bounds.height / bounds.width;
  pageInput.max = pdf.numPages;
  get("page-total").textContent = `/ ${pdf.numPages}`;
  for (const id of ["page-number", "save-book", "sidebar-button", "fit", "zoom-in", "zoom-out"]) get(id).disabled = false;
  for (const id of ["ribbon-page","note-page","finish-book"]) get(id).disabled = false;
  showBookmarks();
  updateSave();
  buildPages();
  status.hidden = true;
  stream.hidden = false;
  showSidebar(!phone.matches);
  goTo(Number(params.get("page")) || progress[bookId]?.page || 1);
  setupReaderSearch({ pdf,
    showResults() { selectPanel("find"); showSidebar(true); },
    jumpTo(page) { if (phone.matches) showSidebar(false); goTo(page); },
  });
}

get("previous").addEventListener("click", () => goTo(activePage - 1));
get("ribbon-page").addEventListener("click", () => { toggleBookmark(bookId,activePage); personalControls(); showBookmarks(); });
get("finish-book").addEventListener("click", () => { markFinished(bookId); personalControls(); });
get("note-page").addEventListener("click", () => {
  notePage = activePage;
  get("reader-note-title").textContent = `Note on page ${notePage}`;
  get("reader-note-text").value = pageNote(bookId,notePage);
  noteDialog.showModal();
});
get("close-reader-note").addEventListener("click", () => noteDialog.close());
get("reader-note-form").addEventListener("submit", (e) => {
  e.preventDefault(); storeNote(bookId,notePage,get("reader-note-text").value); personalControls(); noteDialog.close();
});
let swipe;
stage.addEventListener("touchstart", (e) => {
  if (e.touches.length === 1) swipe={x:e.touches[0].clientX,y:e.touches[0].clientY}; else swipe=undefined;
},{passive:true});
stage.addEventListener("touchend", (e) => {
  if (swipe && pdf && zoom <= 1) {
    const dx=e.changedTouches[0].clientX-swipe.x, dy=e.changedTouches[0].clientY-swipe.y;
    if (Math.abs(dx)>55 && Math.abs(dy)<40) goTo(activePage+(dx<0 ? 1 : -1));
  }
  swipe=undefined;
},{passive:true});
get("next").addEventListener("click", () => goTo(activePage + 1));
pageInput.addEventListener("change", () => goTo(pageInput.valueAsNumber));
get("page-form").addEventListener("submit", (event) => { event.preventDefault(); goTo(pageInput.valueAsNumber); });
get("zoom-in").addEventListener("click", () => changeZoom(zoom + .2));
get("zoom-out").addEventListener("click", () => changeZoom(zoom - .2));
get("fit").addEventListener("click", () => changeZoom(1));
get("sidebar-button").addEventListener("click", () => showSidebar(sidebar.hidden));
get("show-pages").addEventListener("click", () => selectPanel("pages"));
get("show-outline").addEventListener("click", () => selectPanel("outline"));
get("show-find").addEventListener("click", () => selectPanel("find"));
get("save-book").addEventListener("click", () => { toggleSaved(bookId); updateSave(); });
stage.addEventListener("scroll", () => {
  if (frames.length && !scrollFrame) scrollFrame = requestAnimationFrame(syncVisiblePage);
}, { passive: true });
document.addEventListener("keydown", (event) => {
  if (!frames.length || event.target.closest("input, button, textarea, a") || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    goTo(activePage + (event.key === "ArrowRight" ? 1 : -1));
  }
});
let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(fitPages, 140);
});

try { await openBook(); }
catch { status.textContent = "This book could not be opened. Return to the library to choose another title."; }
