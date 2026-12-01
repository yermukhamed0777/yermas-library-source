import { bookCard, loadBooks, node, progress, readUrl, savedBooks, subjectOrder } from "/shared.js";
import "/personal.js";

function subjectCounts(books) {
  const counts = new Map();
  for (const book of books) counts.set(book.subject, (counts.get(book.subject) || 0) + 1);
  return counts;
}

function plural(total) {
  return `${total} ${total === 1 ? "book" : "books"}`;
}

function showHome(books) {
  const counts = subjectCounts(books);
  const inventory = document.querySelector("#hero-inventory");
  const readable = books.filter((book) => !book.catalogOnly).length;
  inventory.textContent = `${plural(books.length)} · ${readable === books.length ? `${counts.size} subjects` : `${readable} in the reader`}`;
  inventory.hidden = false;
  if (savedBooks.size) document.querySelector("#saved-summary").textContent = `${plural(savedBooks.size)} saved on this browser.`;
  document.querySelector("#home-count").textContent = plural(books.length);
  const recent = books.filter((book) => progress[book.id] && !book.catalogOnly)
    .sort((a, b) => progress[b.id].date - progress[a.id].date)[0];
  if (recent) {
    const resume = document.querySelector("#resume");
    const text = node("div");
    const heading = node("h2", "", "Continue reading");
    heading.id = "resume-title";
    text.append(heading, node("p", "", `${recent.title} · page ${progress[recent.id].page}`));
    const action = node("a", "button primary", "Resume book →");
    action.href = readUrl(recent.id);
    resume.append(text, action);
    resume.hidden = false;
  }
}

function normalize(text) {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

function showLibrary(books) {
  const query = document.querySelector("#query");
  const sort = document.querySelector("#sort");
  const readable = document.querySelector("#readable");
  const grid = document.querySelector("#books");
  const filters = document.querySelector("#subjects");
  const select = document.querySelector("#subject-choice");
  const more = document.querySelector("#more");
  const empty = document.querySelector("#empty");
  const gridView = document.querySelector("#grid-view");
  const listView = document.querySelector("#list-view");
  const params = new URLSearchParams(location.search);
  const savedOnly = params.get("saved") === "1";
  const counts = subjectCounts(books);
  const pageSize = 30;
  let shown = pageSize;
  let active = counts.has(params.get("subject")) ? params.get("subject") : "";
  let view = params.get("view") === "list" ? "list" : "grid";
  query.value = (params.get("q") || "").slice(0, query.maxLength);
  sort.value = ["title", "newest"].includes(params.get("sort")) ? params.get("sort") : "shelf";
  readable.checked = params.get("readable") === "1";
  document.querySelector("#reading-filter").hidden = !books.some((book) => book.catalogOnly);

  if (savedOnly) {
    document.querySelector("#library-title").textContent = "Saved books";
    document.querySelector("#library-subtitle").textContent = "Your personal shelf on this browser.";
    document.querySelector("#library-nav").removeAttribute("aria-current");
    document.querySelector("#saved-nav").setAttribute("aria-current", "page");
  }

  const subjectButtons = new Map();
  for (const subject of ["", ...subjectOrder.filter((subject) => counts.has(subject))]) {
    const label = subject || "All subjects";
    const button = node("button", "filter", label);
    button.type = "button";
    button.append(node("span", "filter-count", String(counts.get(subject) || books.length)));
    button.addEventListener("click", () => setSubject(subject));
    subjectButtons.set(subject, button);
    filters.append(button);
    const option = node("option", "", label);
    option.value = subject;
    select.append(option);
  }
  select.hidden = false;

  const indexed = books.map((book) => ({ book, text: normalize([book.title, book.creator, book.subject, book.topic, book.year,
    ...(book.contents || []).map(({ title }) => title)].join(" ")) }));
  const comparators = {
    title: (a, b) => a.title.localeCompare(b.title),
    shelf: (a, b) => Number(Boolean(a.catalogOnly)) - Number(Boolean(b.catalogOnly)) ||
      (a.featured || Infinity) - (b.featured || Infinity) || a.title.localeCompare(b.title),
    newest: (a, b) => Number(b.year || 0) - Number(a.year || 0) || a.title.localeCompare(b.title),
  };

  function matches() {
    const words = normalize(query.value.trim()).split(/\s+/).filter(Boolean);
    return indexed.filter(({ book, text }) => (!active || book.subject === active) &&
      (!savedOnly || savedBooks.has(book.id)) && (!readable.checked || !book.catalogOnly) &&
      words.every((word) => text.includes(word)))
      .map(({ book }) => book).sort(comparators[sort.value]);
  }

  function render(appendFrom = 0) {
    const matching = matches();
    for (const [subject, button] of subjectButtons) button.setAttribute("aria-pressed", String(subject === active));
    select.value = active;
    grid.dataset.view = view;
    gridView.setAttribute("aria-pressed", String(view === "grid"));
    listView.setAttribute("aria-pressed", String(view === "list"));
    document.querySelector("#collection-title").textContent = active || (savedOnly ? "Saved shelf" : "All books");
    document.querySelector("#result-count").textContent = matching.length > shown
      ? `Showing ${shown} of ${plural(matching.length)}` : plural(matching.length);
    const cards = matching.slice(appendFrom, shown).map((book) => bookCard(book, savedOnly ? () => render() : null));
    if (appendFrom) grid.append(...cards);
    else grid.replaceChildren(...cards);

    const emptyShelf = savedOnly && !savedBooks.size;
    empty.hidden = matching.length > 0;
    document.querySelector("#empty-title").textContent = emptyShelf ? "Your saved shelf is empty" : "No matching books";
    document.querySelector("#empty-text").textContent = emptyShelf ? "Save a book from the library or inside the reader." : "Try a shorter search or choose another subject.";
    document.querySelector("#reset").hidden = emptyShelf;
    more.hidden = shown >= matching.length;

    const url = new URL(location.href);
    for (const [key, value] of [["q", query.value.trim()], ["subject", active], ["sort", sort.value === "shelf" ? "" : sort.value], ["view", view === "grid" ? "" : view], ["readable", readable.checked ? "1" : ""]]) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== location.href) history.replaceState(null, "", url);
  }

  function resetAndRender() {
    shown = pageSize;
    render();
  }

  function setSubject(subject) {
    active = subject;
    resetAndRender();
  }

  query.addEventListener("input", resetAndRender);
  sort.addEventListener("change", resetAndRender);
  readable.addEventListener("change", resetAndRender);
  select.addEventListener("change", () => setSubject(select.value));
  gridView.addEventListener("click", () => { view = "grid"; render(); });
  listView.addEventListener("click", () => { view = "list"; render(); });
  document.querySelector("#library-search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    resetAndRender();
  });
  document.querySelector("#reset").addEventListener("click", () => {
    query.value = "";
    readable.checked = false;
    setSubject("");
    query.focus();
  });
  more.addEventListener("click", () => {
    const oldLimit = shown;
    shown += pageSize;
    render(oldLimit);
  });
  render();
}

if (document.body.dataset.page === "home" && location.hash === "#catalog") {
  location.replace("/library.html");
} else {
  try {
    const books = await loadBooks();
    if (document.body.dataset.page === "home") {
      showHome(books);
      const { initRoom } = await import("/home.js");
      initRoom(books);
    }
    else showLibrary(books);
  } catch {
    const error = document.querySelector("#catalog-error, #home-error");
    error.textContent = "The library could not be loaded. Refresh the page to try again.";
    error.hidden = false;
  }
}
