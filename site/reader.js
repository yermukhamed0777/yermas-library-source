import { getDocument, GlobalWorkerOptions } from "/vendor/pdfjs/pdf.min.mjs";
import { bookFile, enableDownload, loadBooks, node, progress, savedBooks, storePage, toggleSaved } from "/shared.js";
import { setupReaderSearch } from "/reader-search.js";
import { bookProgress, hasBookmark, markFinished, pageNote, personal, recordOpen, storeNote, toggleBookmark } from "/personal.js";

const vendor = "/vendor/pdfjs/";
GlobalWorkerOptions.workerSrc = `${vendor}pdf.worker.min.mjs`;
const get = (id) => document.getElementById(id);
const stage = get("reader");
const stream = get("page-stream");
const paged = get("paged-reader");
const leaves = get("page-leaves");
const viewButtons = document.querySelectorAll("[data-reader-view]");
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
let viewMode = "scroll";
let visibleKey = "";
let bookLayout = 0;
let turningSheet = false;
let pageFlip;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const viewKey = "student-library.reader-view";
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
  const first = spreadStart(page);
  const previousDisabled = first <= 1;
  const nextDisabled = first + visibleCount(first) > pdf.numPages;
  for (const id of ["previous", "turn-back"]) get(id).disabled = previousDisabled;
  for (const id of ["next", "turn-forward"]) get(id).disabled = nextDisabled;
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

async function paint(target, miniature, renderWidth = pageWidth, renderHeight = Infinity) {
  if (activeRenders.has(target) || mounted.has(target)) return;
  const state = {};
  activeRenders.set(target, state);
  const number = Number(target.dataset.page);
  try {
    const page = await pdf.getPage(number);
    if (activeRenders.get(target) !== state) return;
    const natural = page.getViewport({ scale: 1 });
    const width = miniature ? Math.min(100, 135 * natural.width / natural.height) : renderWidth;
    const view = page.getViewport({ scale: Math.min(width / natural.width, renderHeight / natural.height) });
    const pixels = Math.min(devicePixelRatio || 1, miniature ? 1 : 1.75);
    const canvas = node("canvas");
    canvas.setAttribute("aria-hidden", "true");
    canvas.width = Math.ceil(view.width * pixels);
    canvas.height = Math.ceil(view.height * pixels);
    canvas.style.width = `${view.width}px`;
    canvas.style.height = `${view.height}px`;
    if (!miniature) {
      ratios.set(number, natural.height / natural.width);
      if (renderHeight === Infinity) target.style.height = `${view.height}px`;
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
    if (!mini && viewMode !== "scroll") return;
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
  if (viewMode !== "scroll") {
    showLeaves();
    return;
  }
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

function spreadStart(page) {
  return viewMode !== "scroll" && page > 1 ? page - page % 2 : page;
}

function visibleCount(first) {
  return viewMode !== "scroll" && first > 1 && first < pdf.numPages ? 2 : 1;
}

function createLeaf(page) {
  const leaf = node("div", "reader-leaf");
  if (page) {
    leaf.dataset.page = page;
    leaf.setAttribute("role", "img");
    leaf.setAttribute("aria-label", `Page ${page} of ${pdf.numPages}`);
  } else {
    leaf.classList.add("blank-leaf");
    leaf.setAttribute("aria-hidden", "true");
  }
  return leaf;
}

function cancelBookTurn() {
  bookLayout++;
  turningSheet = false;
  pageFlip?.cancel();
  pageFlip = undefined;
}

function sheetFace(sheet, side) {
  const face = node("div", `sheet-face sheet-${side}`);
  if (sheet.classList.contains("blank-leaf")) face.classList.add("blank-leaf");
  const original = sheet.querySelector("canvas");
  if (original) {
    const copy = original.cloneNode();
    copy.getContext("2d").drawImage(original, 0, 0);
    face.append(copy);
  }
  return face;
}

async function showPhysicalBook(direction) {
  const first = spreadStart(activePage);
  const ratio = Math.max(1.34, Math.min(defaultRatio, 1.55));
  const availableWidth = (stage.clientWidth - 80) / 2;
  const availableHeight = (stage.clientHeight - 84) / ratio;
  const width = Math.max(55, Math.floor(Math.min(availableWidth, availableHeight, pageWidthLimit) * zoom));
  const height = Math.round(width * ratio);
  const key = `book:${first}:${width}`;
  if (key === visibleKey) return;
  visibleKey = key;
  cancelBookTurn();
  const layout = bookLayout;
  const previous = [...leaves.querySelectorAll(":scope > .reader-leaf")];
  const animate = Boolean(direction && !reducedMotion.matches && previous.length === 2);
  const numbers = first === 1 ? [null, 1] : [first, first < pdf.numPages ? first + 1 : null];
  const sheets = numbers.map(page => {
    const leaf = createLeaf(page);
    leaf.style.width = `${width}px`;
    leaf.style.height = `${height}px`;
    return leaf;
  });
  leaves.dataset.turn = "";
  leaves.dataset.paired = "true";
  turningSheet = animate;
  if (!animate) leaves.replaceChildren(...sheets);
  try {
    await Promise.all(sheets.map((sheet, index) => numbers[index] && paint(sheet, false, width, height)));
    if (layout !== bookLayout) return;
    if (animate) {
      const forward = direction > 0;
      const from = forward ? 1 : 0;
      const flap = node("div", `turning-sheet ${forward ? "turning-forward" : "turning-back"}`);
      flap.setAttribute("aria-hidden", "true");
      flap.append(sheetFace(previous[from], "front"), sheetFace(sheets[1 - from], "back"));
      leaves.replaceChildren(...(forward ? [previous[0], sheets[1]] : [sheets[0], previous[1]]), flap);
      const end = forward ? -180 : 180;
      pageFlip = flap.animate([
        { transform: "rotateY(0deg)" },
        { transform: `rotateY(${end * .53}deg)`, offset: .5 },
        { transform: `rotateY(${end}deg)` },
      ], { duration: 680, easing: "cubic-bezier(.39,.12,.32,1)", fill: "forwards" });
      await pageFlip.finished.catch(() => {});
      if (layout !== bookLayout) return;
      leaves.replaceChildren(...sheets);
    }
    get("visible-pages").textContent = visibleCount(first) === 1
      ? `Page ${first} of ${pdf.numPages}`
      : `Pages ${first}–${first + 1} of ${pdf.numPages}`;
  } finally {
    for (const sheet of [...previous, ...sheets]) {
      if (sheet.parentElement !== leaves) dispose(sheet);
    }
    if (layout === bookLayout) {
      pageFlip = undefined;
      turningSheet = false;
    }
  }
}

async function showLeaves(direction = 0) {
  if (viewMode === "book") {
    await showPhysicalBook(direction);
    return;
  }
  const first = spreadStart(activePage);
  const count = visibleCount(first);
  const columns = viewMode === "spread" && pdf.numPages > 1 ? 2 : 1;
  const availableWidth = (stage.clientWidth - 64) / columns;
  const availableHeight = stage.clientHeight - 64;
  const scale = zoom;
  const fittedWidth = (ratio) => Math.max(64, Math.floor(Math.min(availableWidth, availableHeight / ratio, pageWidthLimit) * scale));
  const key = [viewMode, first, availableWidth, availableHeight, scale].join(":");
  if (key === visibleKey) return;
  visibleKey = key;
  for (const leaf of leaves.children) dispose(leaf);
  const sheets = Array.from({ length: count }, (_, index) => {
    const page = first + index;
    return createLeaf(page);
  });
  function sizeSheets(pageRatios) {
    const width = fittedWidth(Math.max(...pageRatios));
    sheets.forEach((leaf, index) => {
      leaf.style.width = `${width}px`;
      leaf.style.height = `${width * pageRatios[index]}px`;
    });
    return width;
  }
  leaves.dataset.paired = String(count === 2);
  leaves.dataset.turn = direction > 0 ? "forward" : direction < 0 ? "back" : "";
  const label = count === 1 ? `Page ${first} of ${pdf.numPages}` : `Pages ${first}–${first + 1} of ${pdf.numPages}`;
  get("visible-pages").textContent = label;
  sizeSheets(sheets.map((_, index) => ratios.get(first + index) || defaultRatio));
  leaves.replaceChildren(...sheets);
  const measured = await Promise.all(sheets.map(async (_, index) => {
    const number = first + index;
    if (ratios.has(number)) return ratios.get(number);
    try {
      const page = await pdf.getPage(number);
      const size = page.getViewport({ scale: 1 });
      const ratio = size.height / size.width;
      ratios.set(number, ratio);
      return ratio;
    } catch { return defaultRatio; }
  }));
  if (leaves.firstElementChild !== sheets[0]) return;
  const width = sizeSheets(measured);
  for (const sheet of sheets) paint(sheet, false, width);
}

function goTo(page, direction = 0) {
  if (!frames.length || !Number.isFinite(page)) return;
  const number = Math.max(1, Math.min(frames.length, Math.trunc(page)));
  setActive(number);
  if (viewMode === "scroll") stage.scrollTop = stream.offsetTop + frames[number - 1].offsetTop - 10;
  else {
    if (direction || spreadStart(number) !== Number(leaves.firstElementChild?.dataset.page)) {
      stage.scrollTop = 0;
      stage.scrollLeft = 0;
    }
    showLeaves(direction);
  }
}

function turn(direction) {
  if (!pdf || turningSheet) return;
  const first = spreadStart(activePage);
  if (direction < 0) {
    if (first === 1) return;
    goTo(first - (viewMode !== "scroll" ? 2 : 1), direction);
  } else {
    const next = first + visibleCount(first);
    if (next <= pdf.numPages) goTo(next, direction);
  }
  if (document.activeElement?.disabled && document.activeElement.classList.contains("page-turn")) stage.focus();
}

function changeView(mode) {
  cancelBookTurn();
  const page = activePage;
  viewMode = mode;
  for (const button of viewButtons) button.setAttribute("aria-pressed", String(button.dataset.readerView === mode));
  stage.dataset.view = mode;
  stage.setAttribute("aria-label", { scroll: "Scrollable book pages", book: "Book view", spread: "Two-page reading view" }[mode]);
  get("fit").setAttribute("aria-label", mode === "scroll" ? "Fit to width" : "Fit pages");
  stream.hidden = mode !== "scroll";
  paged.hidden = mode === "scroll";
  visibleKey = "";
  if (mode === "scroll") {
    for (const leaf of leaves.children) dispose(leaf);
    leaves.replaceChildren();
  } else {
    for (const target of new Set([...mounted, ...activeRenders.keys()])) {
      if (target.parentElement === stream) dispose(target);
    }
  }
  stage.scrollLeft = 0;
  if (mode === "scroll") fitPages();
  goTo(page);
}

function syncVisiblePage() {
  scrollFrame = null;
  if (viewMode !== "scroll") return;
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
  const page = Number(params.get("page")) || progress[bookId]?.page || 1;
  activePage = Math.max(1, Math.min(pdf.numPages, Math.trunc(page)));
  let preferred;
  try { preferred = localStorage.getItem(viewKey); } catch {}
  changeView(preferred === "book" || preferred === "spread" ? preferred : "scroll");
  showSidebar(!phone.matches);
  for (const button of viewButtons) button.disabled = false;
  setupReaderSearch({ pdf,
    showResults() { selectPanel("find"); showSidebar(true); },
    jumpTo(page) { if (phone.matches) showSidebar(false); goTo(page); },
  });
}

get("previous").addEventListener("click", () => turn(-1));
get("turn-back").addEventListener("click", () => turn(-1));
get("turn-forward").addEventListener("click", () => turn(1));
for (const button of viewButtons) button.addEventListener("click", () => {
  if (button.dataset.readerView === viewMode) return;
  changeView(button.dataset.readerView);
  try { localStorage.setItem(viewKey, viewMode); } catch {}
});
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
    if (Math.abs(dx)>55 && Math.abs(dy)<40) turn(dx<0 ? 1 : -1);
  }
  swipe=undefined;
},{passive:true});
get("next").addEventListener("click", () => turn(1));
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
  if (frames.length && viewMode === "scroll" && !scrollFrame) scrollFrame = requestAnimationFrame(syncVisiblePage);
}, { passive: true });
document.addEventListener("keydown", (event) => {
  if (!frames.length || event.target.closest("input, button:not(.page-turn), textarea, a") || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    turn(event.key === "ArrowRight" ? 1 : -1);
  }
});
let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(fitPages, 140);
});

try { await openBook(); }
catch { status.textContent = "This book could not be opened. Return to the library to choose another title."; }
