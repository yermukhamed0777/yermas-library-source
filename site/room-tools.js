import { bookFile, enableDownload, node, readUrl, savedBooks, toggleSaved } from "/shared.js";
import { bookProgress, exportProgress, hasBookmark, importProgress, isGold, pageNote, personal, recordOpen, setPreference, storeNote, toggleBookmark } from "/personal.js";

const get = (id) => document.getElementById(id);

export function setupJournal(books, shelves, glow) {
  const settings = get("room-settings");
  const brightness = get("room-brightness");
  const controls = [["setting-size", "textSize", "value"], ["setting-font", "easyFont", "checked"],
    ["setting-contrast", "contrast", "checked"], ["setting-game", "games", "checked"]];
  const input = (id, field, prop) => {
    const el = get(id);
    el[prop] = personal.settings[field];
    el.addEventListener("change", () => { setPreference(field, el[prop]); refresh(); });
  };
  for (const [id, field, prop] of controls) input(id, field, prop);
  brightness.value = personal.settings.brightness;
  brightness.addEventListener("input", () => setPreference("brightness", Number(brightness.value)));
  get("show-settings").addEventListener("click", () => settings.showModal());
  get("backup-export").addEventListener("click", exportProgress);
  get("backup-import").addEventListener("change", async (e) => {
    try {
      await importProgress(e.target.files[0]);
      brightness.value = personal.settings.brightness;
      for (const [id, field, prop] of controls) get(id)[prop] = personal.settings[field];
      get("settings-status").textContent = "Backup merged with this browser’s progress.";
      refresh();
    } catch { get("settings-status").textContent = "Choose a valid Yerma’s Library backup."; }
    e.target.value = "";
  });
  function refresh() {
    const games = personal.settings.games;
    const opened = books.filter((book) => bookProgress(book.id)?.open);
    get("room-journal").hidden = !games;
    if (!games) {
      get("discover-note").hidden = true;
      get("discovered-note").hidden = true;
    }
    glow();
    if (!games) return;
    const gold = opened.filter(isGold).length;
    get("passport-summary").textContent = `${opened.length} books explored · ${gold} gold stamps`;
    get("passport-stamps").replaceChildren(...opened.map((book) => node("li", "", `${isGold(book) ? "★ Gold" : "◇ Opened"} · ${book.title}`)));
    const total = [...shelves.values()].filter((group) => group.length).length;
    const explored = new Set(opened.map((b) => b.subject)).size;
    get("quest-status").textContent = explored === total
      ? "★ Badge earned for opening a book on every shelf."
      : `Open a book on each shelf. ${explored} of ${total} shelves explored.`;
    const unseen = books.filter((b) => !bookProgress(b.id)?.open);
    const day = new Date();
    const pick = unseen[(day.getFullYear() * 371 + day.getMonth() * 31 + day.getDate()) % unseen.length];
    const link = get("pick-book");
    link.hidden = !pick;
    if (pick) {
      link.textContent = pick.title;
      link.href = `/book.html?id=${pick.id}`;
    }
    get("pick-reason").textContent = pick ? `An unexplored book in ${pick.subject}.` : "Your passport covers the whole library.";
  }
  refresh();
  return refresh;
}

export function setupOpenBook(books, refresh, follow) {
  const surface = get("dialog-cover");
  let current, documentTask, page = 1, serial = 0, swipe;
  function controls() {
    const locked = current.catalogOnly;
    get("preview-controls").hidden = locked;
    get("preview-back").disabled = page === 1;
    get("preview-next").disabled = page >= current.pages;
    get("preview-location").textContent = `Page ${page} of ${current.pages}`;
    get("dialog-read").href = readUrl(current.id, page);
    get("dialog-ribbon").textContent = hasBookmark(current.id, page) ? "Remove bookmark" : "Bookmark page";
    get("dialog-ribbon").setAttribute("aria-pressed", String(hasBookmark(current.id, page)));
    get("dialog-save").textContent = savedBooks.has(current.id) ? "Saved" : "Save book";
    get("dialog-save").setAttribute("aria-pressed", String(savedBooks.has(current.id)));
    get("dialog-note-text").value = pageNote(current.id, page);
    get("dialog-note-status").textContent = "";
  }
  async function paint() {
    const requested = ++serial;
    const book = current;
    const number = page;
    controls();
    delete surface.dataset.turn;
    if (number === 1 && book.firstPage) {
      const img = node("img");
      img.src = book.firstPage;
      img.alt = `First page of ${book.title}`;
      img.addEventListener("error", () => { if (serial === requested) void renderPdf(book, number, requested); }, {once:true});
      surface.replaceChildren(img);
      requestAnimationFrame(() => { surface.dataset.turn = ""; });
    } else if (!book.catalogOnly) await renderPdf(book, number, requested);
    else if (book.cover) {
      const img = node("img");
      img.src = book.cover;
      img.alt = `Cover of ${book.title}`;
      surface.replaceChildren(img);
    } else surface.replaceChildren(node("span", "catalog-cover-title", book.title));
    if (!book.catalogOnly && requested === serial) recordOpen(book.id, number);
  }
  async function renderPdf(book, number, requested) {
    surface.replaceChildren(node("p", "", "Opening page…"));
    try {
      const base = "/vendor/pdfjs/";
      const pdfjs = await import(base + "pdf.min.mjs");
      if (requested !== serial) return;
      pdfjs.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.mjs";
      documentTask ||= pdfjs.getDocument({url:bookFile(book), cMapUrl:base+"cmaps/", cMapPacked:true,
        standardFontDataUrl:base+"standard_fonts/", wasmUrl:base+"wasm/", iccUrl:base+"iccs/",
        disableStream:true, disableAutoFetch:true, isEvalSupported:false});
      const pdf = await documentTask.promise;
      const leaf = await pdf.getPage(number);
      const view = leaf.getViewport({scale:1});
      const viewport = leaf.getViewport({scale:Math.min(2, 780/view.width)});
      const canvas = node("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `Page ${number} of ${book.title}`);
      await leaf.render({canvas,viewport}).promise;
      if (requested === serial) {
        surface.replaceChildren(canvas);
        requestAnimationFrame(() => { surface.dataset.turn = ""; });
      }
    } catch { if (requested === serial) surface.replaceChildren(node("p", "", "This page could not be previewed. Open the reader to try again.")); }
  }
  function turn(amount) {
    const next = page + amount;
    if (!current || current.catalogOnly || next < 1 || next > current.pages) return;
    page = next;
    void paint();
  }
  get("preview-back").addEventListener("click", () => turn(-1));
  get("preview-next").addEventListener("click", () => turn(1));
  surface.addEventListener("touchstart", (e) => { swipe = { x:e.changedTouches[0].clientX,y:e.changedTouches[0].clientY }; }, {passive:true});
  surface.addEventListener("touchend", (e) => {
    if (!swipe) return;
    const dx = e.changedTouches[0].clientX - swipe.x;
    if (Math.abs(dx)>45 && Math.abs(e.changedTouches[0].clientY-swipe.y)<55) turn(dx<0 ? 1 : -1);
    swipe = undefined;
  }, {passive:true});
  get("dialog-save").addEventListener("click", () => { toggleSaved(current.id); controls(); });
  get("dialog-ribbon").addEventListener("click", () => { toggleBookmark(current.id,page); controls(); });
  get("dialog-note").addEventListener("click", () => {
    const form = get("dialog-note-form");
    form.hidden = !form.hidden;
    if (!form.hidden) get("dialog-note-text").focus();
  });
  get("dialog-note-form").addEventListener("submit", (e) => {
    e.preventDefault();
    storeNote(current.id,page,get("dialog-note-text").value);
    get("dialog-note-status").textContent = "Page note saved.";
  });
  function close() {
    serial++;
    if (documentTask) void documentTask.destroy().catch(() => {});
    documentTask = undefined;
    current = undefined;
  }
  function open(book) {
    close(); current = book; page = 1; recordOpen(book.id);
    get("dialog-title").textContent = book.title;
    get("dialog-author").textContent = book.creator || "Author unconfirmed";
    get("dialog-description").textContent = "";
    const snippet = node("p", "", book.fact || "Needs fact. A source for this edition is still being checked.");
    const fact = get("dialog-fact");
    fact.replaceChildren(node("strong", "", book.title), node("p", "", book.creator || "Author unconfirmed"), snippet);
    if (book.factSource) {
      const source = node("a","","Fact source"); source.href = book.factSource; fact.append(source);
    }
    get("dialog-details").href = `/book.html?id=${book.id}`;
    get("dialog-chapters").href = `/book.html?id=${book.id}#inside-title`;
    for (const id of ["dialog-read","dialog-chapters","dialog-ribbon","dialog-note","dialog-download"]) get(id).hidden = Boolean(book.catalogOnly);
    get("dialog-note-form").hidden = true;
    if (!book.catalogOnly) enableDownload(get("dialog-download"),book);
    const related = books.filter((other) => other.id !== book.id && other.subject === book.subject)
      .sort((a,b) => Number(b.topic === book.topic) - Number(a.topic === book.topic)).slice(0,3);
    get("dialog-related").hidden = !personal.settings.games || !related.length;
    get("related-list").replaceChildren(...related.map((other) => {
      const button = node("button","button room-button",other.title); button.type = "button";
      button.addEventListener("click", () => follow(other, related)); return button;
    }));
    void paint(); refresh();
  }
  return {open,close};
}
