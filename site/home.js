import { setupOpenBook, setupJournal } from "/room-tools.js";
import { bookProgress, discover, personal } from "/personal.js";
import { node, readUrl, subjectOrder } from "/shared.js";

const byId = (id) => document.getElementById(id);
const bindings = ["#434e55", "#744436", "#455047", "#705838", "#55445e", "#36515a", "#764d47", "#525a40"];
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const phone = matchMedia("(max-width: 700px)");
const tablet = matchMedia("(max-width: 1080px)");

function styleSpine(spine, book, index, miniature = false) {
  const pages = Math.max(1, Number(book.pages) || 1);
  const seed = Number.parseInt(book.id.slice(0, 6), 16) || index;
  spine.style.setProperty("--binding", bindings[(seed + index) % bindings.length]);
  spine.style.setProperty("--spine-width", `${Math.round(28 + Math.min(40, Math.sqrt(pages)))}px`);
  spine.style.setProperty("--spine-height", miniature ? `${58 + seed % 41}%` : `${151 + seed % 71}px`);
}

function shelfButton(subject, books, index) {
  const button = node("button", "room-bay");
  button.type = "button";
  button.style.setProperty("--bay-angle", `${(2 - index % 5) * 4}deg`);
  const quantity = `${books.length} ${books.length === 1 ? "book" : "books"}`;
  button.setAttribute("aria-describedby", "room-subjects");
  const plaque = node("span", "bay-plaque");
  plaque.append(node("strong", "", subject), node("small", "", quantity));
  const shelves = node("span", "bay-shelves");
  shelves.setAttribute("aria-hidden", "true");
  for (let row = 0; row < 3; row++) {
    const rail = node("span", "bay-row");
    for (let spine = 0; spine < 13; spine++) {
      const miniature = node("span", "bay-book");
      styleSpine(miniature, books[(row * 13 + spine) % books.length], spine + row, true);
      rail.append(miniature);
    }
    shelves.append(rail);
  }
  button.append(plaque, shelves, node("span", "bay-glow"));
  return button;
}

function controlPan(track) {
  const previous = byId("bay-previous");
  const next = byId("bay-next");
  function refresh() {
    previous.disabled = track.scrollLeft <= 3;
    next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 3;
  }
  function move(direction) {
    const bay = track.querySelector(".room-bay");
    if (!bay) return;
    track.scrollBy({ left: direction * (bay.offsetWidth + 10), behavior: motion.matches ? "instant" : "smooth" });
  }
  previous.addEventListener("click", () => move(-1));
  next.addEventListener("click", () => move(1));
  track.addEventListener("scroll", refresh, { passive: true });
  new ResizeObserver(refresh).observe(track);
  let pointer;
  let suppressClick = false;
  track.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button === 0) {
      pointer = { id: event.pointerId, x: event.clientX, left: track.scrollLeft };
      suppressClick = false;
    }
  });
  track.addEventListener("pointermove", (event) => {
    if (!pointer || pointer.id !== event.pointerId) return;
    const delta = event.clientX - pointer.x;
    if (Math.abs(delta) < 8 && !suppressClick) return;
    if (!suppressClick) {
      suppressClick = true;
      track.dataset.dragging = "";
      track.setPointerCapture(event.pointerId);
    }
    track.scrollLeft = pointer.left - delta;
  });
  function endDrag() {
    pointer = undefined;
    delete track.dataset.dragging;
    setTimeout(() => { suppressClick = false; }, 0);
  }
  track.addEventListener("pointerup", endDrag);
  track.addEventListener("pointercancel", endDrag);
  track.addEventListener("pointerleave", () => { if (!suppressClick) pointer = undefined; });
  track.addEventListener("click", (event) => {
    if (suppressClick) { event.preventDefault(); event.stopPropagation(); }
  }, true);
  refresh();
}

function intro(room) {
  if (motion.matches) return;
  try {
    if (sessionStorage.getItem("yermas-library-room-intro")) return;
    sessionStorage.setItem("yermas-library-room-intro", "1");
  } catch { return; }
  const skip = byId("skip-intro");
  const countdown = setTimeout(finish, 2350);
  function finish() {
    clearTimeout(countdown);
    room.classList.remove("intro");
    skip.hidden = true;
    document.removeEventListener("click", finish, true);
    document.removeEventListener("keydown", onEscape, true);
  }
  function onEscape(event) { if (event.key === "Escape") { event.preventDefault(); finish(); } }
  room.classList.add("intro");
  skip.hidden = false;
  document.addEventListener("click", finish, true);
  document.addEventListener("keydown", onEscape, true);
  skip.addEventListener("click", finish);
}

export function initRoom(books) {
  const room = document.querySelector(".room");
  const track = byId("room-track");
  const overview = byId("room-overview");
  const shelf = byId("shelf-view");
  const spines = byId("shelf-books");
  const fact = byId("fact-content");
  const open = byId("fact-open");
  const dialog = byId("shelf-book-dialog");
  const shelves = new Map(subjectOrder.map((subject) => [subject, []]));
  for (const book of books) {
    if (!shelves.has(book.subject)) shelves.set(book.subject, []);
    shelves.get(book.subject).push(book);
  }
  const bays = new Map();
  for (const [subject, group] of shelves) {
    if (!group.length) continue;
    group.sort((a, b) => Number(Boolean(a.catalogOnly)) - Number(Boolean(b.catalogOnly)) ||
      (a.featured || Infinity) - (b.featured || Infinity) || a.title.localeCompare(b.title));
    const button = shelfButton(subject, group, bays.size);
    button.addEventListener("click", () => showShelf(subject));
    bays.set(subject, button);
    track.append(button);
  }
  track.setAttribute("aria-busy", "false");
  controlPan(track);
  const scroll = byId("shelf-scroll");
  const light = byId("lantern-light");
  const glow = () => {
    for (const [name, button] of bays) {
      const group = shelves.get(name);
      const count = group.filter((book) => bookProgress(book.id)?.open).length;
      const text = personal.settings.games ? ` · ${count} explored` : "";
      button.querySelector("small").textContent = `${group.length} ${group.length === 1 ? "book" : "books"}${text}`;
      button.querySelector(".bay-glow").style.setProperty("--explored", personal.settings.games ? `${count / group.length * 100}%` : "0%");
    }
  };
  const refresh = setupJournal(books, shelves, glow);
  let lightFrame;
  function illuminate(x, y) {
    cancelAnimationFrame(lightFrame);
    lightFrame = requestAnimationFrame(() => {
      const bounds = room.getBoundingClientRect();
      light.style.setProperty("--lantern-x", `${x - bounds.left}px`);
      light.style.setProperty("--lantern-y", `${y - bounds.top}px`);
      if (!motion.matches) {
        room.style.setProperty("--pan-x", `${(0.5 - (x - bounds.left) / bounds.width) * 18}px`);
        room.style.setProperty("--pan-y", `${(0.5 - (y - bounds.top) / bounds.height) * 10}px`);
      }
      for (const item of room.querySelectorAll(shelf.hidden ? ".room-bay" : ".book-spine")) {
        const rect = item.getBoundingClientRect();
        const distance = Math.hypot(x - rect.x - rect.width / 2, y - Math.max(rect.y, Math.min(y, rect.bottom)));
        item.style.setProperty("--near-light", Math.max(0, 1 - distance / 186));
        if (personal.settings.games && distance < 65 && item.dataset.note && selected?.spine === item) byId("discover-note").hidden = false;
      }
    });
  }
  room.addEventListener("pointermove", (e) => illuminate(e.clientX,e.clientY), {passive:true});
  room.addEventListener("pointerdown", (e) => illuminate(e.clientX,e.clientY), {passive:true});

  let subject;
  let start = 0;
  let selected;
  let lifted;
  let plank = 0;
  let rendered = "";
  let related = new Set();
  const capacity = 16;
  const preview = setupOpenBook(books, () => refresh(), (book, siblings) => {
    preview.close();
    dialog.close();
    if (lifted) delete lifted.dataset.lifted;
    related = new Set(siblings.map(item => item.id));
    showShelf(book.subject, shelves.get(book.subject).indexOf(book));
    const spine = spines.querySelector(`[data-id="${book.id}"]`);
    if (spine) { choose(book, spine); openBook(book, spine); }
  });
  function step() { return phone.matches ? 50 : tablet.matches ? 56 : 66; }
  function pageSize() { return Math.max(1, Math.floor(scroll.clientWidth / step())); }
  function setLocation() {
    const url = new URL(location.href);
    if (subject) url.searchParams.set("shelf", subject); else url.searchParams.delete("shelf");
    if (subject && start) url.searchParams.set("book", start + 1); else url.searchParams.delete("book");
    history.replaceState(history.state, "", url);
  }
  function choose(book, spine) {
    if (selected?.spine === spine) {
      if (personal.settings.games && spine.dataset.note && spine.matches(":focus-visible")) byId("discover-note").hidden = false;
      return;
    }
    selected?.spine.setAttribute("aria-pressed", "false");
    selected = { book, spine };
    spine.setAttribute("aria-pressed", "true");
    const author = node("p", "fact-author", book.creator || "Author unconfirmed");
    const explanation = node("p", "", book.fact || "A sourced fact is still needed for this edition.");
    fact.replaceChildren(node("strong", "", book.title), author, explanation);
    if (book.fact && book.factSource) {
      const source = node("a", "", "Fact source");
      source.href = book.factSource;
      fact.append(source);
    }
    delete fact.dataset.revealed;
    requestAnimationFrame(() => { if (selected?.spine === spine) fact.dataset.revealed = ""; });
    open.disabled = false;
    byId("discovered-note").hidden = true;
    byId("discover-note").hidden = !personal.settings.games || !spine.dataset.note || !spine.matches(":focus-visible");
    if (bookProgress(book.id)?.discovered && personal.settings.games) byId("discover-note").hidden = false;
  }
  function displayBooks() {
    if (!subject || dialog.open) return;
    const group = shelves.get(subject);
    const first = plank * capacity;
    const total = Math.min(capacity, group.length - first);
    const stride = step();
    const offset = Math.min(total - 1, Math.floor(scroll.scrollLeft / stride));
    start = first + offset;
    const from = Math.max(0, offset - 1);
    const to = Math.min(total, offset + pageSize() + 3);
    byId("shelf-previous").disabled = scroll.scrollLeft <= 2;
    byId("shelf-next").disabled = scroll.scrollLeft + scroll.clientWidth >= total * stride - 2;
    byId("plank-up").disabled = plank === 0;
    byId("plank-down").disabled = first + total === group.length;
    byId("plank-position").textContent = `Plank ${plank + 1} of ${Math.ceil(group.length / capacity)}`;
    byId("shelf-range").textContent = `${start + 1}–${Math.min(start + pageSize(), first + total)} of ${group.length}`;
    setLocation();
    const signature = [subject, plank, from, to, stride].join("|");
    if (signature === rendered) return;
    rendered = signature;
    const selectedId = selected?.book.id;
    const focusedId = document.activeElement?.dataset.id;
    selected = undefined;
    spines.style.setProperty("--stride", `${stride}px`);
    const spacer = (width) => {
      const el = node("span", "spine-spacer");
      el.style.width = `${width}px`;
      el.setAttribute("aria-hidden", "true");
      return el;
    };
    const windowed = group.slice(first + from, first + to);
    const row = windowed.map((book, index) => {
      const wrap = node("div", "spine-slot");
      const spine = node("button", "book-spine");
      spine.type = "button";
      spine.dataset.id = book.id;
      if (related.has(book.id)) spine.dataset.related = "";
      if (book === group.find((entry) => entry.fact)) spine.dataset.note = "true";
      spine.setAttribute("aria-label", [book.title, book.creator].filter(Boolean).join(" · "));
      spine.setAttribute("aria-pressed", "false");
      styleSpine(spine, book, first + from + index);
      spine.append(node("span", "spine-title", book.title));
      spine.addEventListener("pointerenter", (event) => { if (event.pointerType !== "touch") choose(book, spine); });
      spine.addEventListener("focus", () => choose(book, spine));
      let drag;
      spine.addEventListener("pointerdown", (event) => {
        if (event.pointerType !== "touch" && event.pointerType !== "pen") return;
        choose(book, spine);
        drag = { x: event.clientX, y: event.clientY };
        spine.dataset.pulling = "";
        spine.setPointerCapture(event.pointerId);
      });
      spine.addEventListener("pointermove", (event) => {
        if (drag) spine.style.setProperty("--pull", `${Math.min(90, Math.max(-22, event.clientY - drag.y))}px`);
      });
      function endDrag() { drag = undefined; delete spine.dataset.pulling; spine.style.removeProperty("--pull"); }
      spine.addEventListener("pointercancel", endDrag);
      spine.addEventListener("pointerup", (event) => {
        if (drag && Math.abs(event.clientY - drag.y) > 35 && Math.abs(event.clientX - drag.x) < 60) openBook(book, spine);
        endDrag();
      });
      spine.addEventListener("click", () => { choose(book, spine); openBook(book, spine); });
      spine.addEventListener("keydown", (e) => {
        if (!["ArrowLeft","ArrowRight"].includes(e.key)) return;
        const at = first + from + index + (e.key === "ArrowLeft" ? -1 : 1);
        if (at < first || at >= first + total) return;
        e.preventDefault();
        scroll.scrollLeft = Math.max(0, (at - first - Math.floor(pageSize() / 2)) * stride);
        displayBooks();
        spines.querySelector(`[data-id="${group[at].id}"]`)?.focus({preventScroll:true});
      });
      wrap.append(spine);
      return wrap;
    });
    spines.replaceChildren(spacer(from * stride), ...row, spacer((total - to) * stride));
    const choice = Math.max(0, windowed.findIndex((b) => b.id === selectedId));
    if (windowed[choice]) choose(windowed[choice], row[choice].firstElementChild);
    if (focusedId) spines.querySelector(`[data-id="${focusedId}"]`)?.focus({preventScroll:true});
  }
  function showShelf(name, offset = 0, focus = true) {
    subject = name;
    start = Math.max(0, Math.min(offset, shelves.get(name).length - 1));
    plank = Math.floor(start / capacity);
    rendered = "";
    overview.hidden = true;
    shelf.hidden = false;
    room.dataset.view = "shelf";
    byId("shelf-title").textContent = name;
    const total = shelves.get(name).length;
    byId("shelf-count").textContent = `${total} ${total === 1 ? "book" : "books"}`;
    byId("shelf-list").href = `/library.html?view=list&subject=${encodeURIComponent(name)}`;
    scroll.scrollLeft = 0;
    displayBooks();
    scroll.scrollLeft = (offset % capacity) * step();
    displayBooks();
    if (focus) byId("shelf-title").focus();
  }
  function resetRoom() {
    const previous = bays.get(subject);
    subject = undefined;
    selected = undefined;
    shelf.hidden = true;
    overview.hidden = false;
    delete room.dataset.view;
    room.dataset.returning = "";
    setTimeout(() => { delete room.dataset.returning; }, 450);
    setLocation();
    previous?.focus();
  }
  function openBook(book, spine) {
    if (dialog.open) return;
    lifted = spine;
    spine.dataset.lifted = "";
    preview.open(book);
    dialog.showModal();
  }
  function closeBook() {
    if (!dialog.open || dialog.hasAttribute("data-closing")) return;
    dialog.dataset.closing = "";
    setTimeout(() => {
      preview.close();
      dialog.close();
      delete dialog.dataset.closing;
      if (lifted) { delete lifted.dataset.lifted; lifted.focus(); }
    }, motion.matches ? 0 : 290);
  }
  byId("back-to-room").addEventListener("click", resetRoom);
  const pan = (direction) => scroll.scrollBy({left:direction * pageSize() * step(), behavior:motion.matches ? "instant" : "smooth"});
  byId("shelf-previous").addEventListener("click", () => pan(-1));
  byId("shelf-next").addEventListener("click", () => pan(1));
  function movePlank(amount) { plank += amount; rendered = ""; scroll.scrollLeft = 0; displayBooks(); }
  byId("plank-up").addEventListener("click", () => movePlank(-1));
  byId("plank-down").addEventListener("click", () => movePlank(1));
  let scrollFrame;
  scroll.addEventListener("scroll", () => {
    cancelAnimationFrame(scrollFrame);
    scrollFrame = requestAnimationFrame(displayBooks);
  }, {passive:true});
  new ResizeObserver(displayBooks).observe(scroll);
  byId("discover-note").addEventListener("click", () => {
    if (!selected || !personal.settings.games) return;
    discover(selected.book.id);
    const another = shelves.get(subject).find((book) => book.id !== selected.book.id && book.fact);
    const note = byId("discovered-note");
    note.textContent = another ? `A trail from this shelf leads to ${another.title}. ${another.fact}` : selected.book.fact;
    note.hidden = false;
  });
  open.addEventListener("click", () => { if (selected) openBook(selected.book, selected.spine); });
  byId("dialog-close").addEventListener("click", closeBook);
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); closeBook(); });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && subject && !dialog.open && !event.defaultPrevented) resetRoom();
  });

  const params = new URLSearchParams(location.search);
  const requested = params.get("shelf");
  if (bays.has(requested)) showShelf(requested, Number(params.get("book")) - 1 || 0, false);
  else intro(room);
}
