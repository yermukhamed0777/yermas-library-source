export const subjectOrder = ["Materials & manufacturing", "Mechanical & systems", "Chemical engineering", "Physics", "Olympiad physics", "Mathematics", "Electronics & robotics", "Computing", "General reference", "Exam preparation"];

export function node(tag, className, text) {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (text) result.textContent = text;
  return result;
}

export function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}

export function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { /* Reading remains available when storage is disabled. */ }
}

export const savedKey = "student-library.saved";
export const progressKey = "student-library.progress";
export const savedBooks = new Set(read(savedKey, []));
export const progress = read(progressKey, {});

export function toggleSaved(id) {
  if (savedBooks.has(id)) savedBooks.delete(id);
  else savedBooks.add(id);
  write(savedKey, [...savedBooks]);
  return savedBooks.has(id);
}

export function storePage(id, page) {
  progress[id] = { page, date: Date.now() };
  write(progressKey, progress);
}

export function readUrl(id, page) {
  return `/read.html?id=${encodeURIComponent(id)}${Number.isInteger(page) ? `&page=${page}` : ""}`;
}

export async function loadBooks() {
  const response = await fetch("/catalog.json");
  if (!response.ok) throw new Error("The catalog could not be loaded.");
  return response.json();
}

export function bookFile(book) {
  return book.pdfUrl || `/books/${encodeURIComponent(book.id)}`;
}

export function enableDownload(link, book) {
  link.href = book.downloadUrl || book.pdfUrl || `/download/${encodeURIComponent(book.id)}`;
  if (book.pdfUrl && !book.downloadUrl) link.download = `${book.title}.pdf`;
}

export function bookCard(book, afterSave) {
  const card = node("article", "book");
  const link = node("a", "book-main");
  link.href = `/book.html?id=${encodeURIComponent(book.id)}`;
  const cover = node("div", "book-cover");
  if (book.cover) {
    const image = node("img");
    image.src = book.cover;
    image.alt = "";
    image.loading = "lazy";
    cover.append(image);
  } else {
    cover.classList.add("catalog-cover");
    const label = node("span", "catalog-cover-title", book.title);
    label.setAttribute("aria-hidden", "true");
    cover.append(label);
  }

  const details = node("div", "book-details");
  details.append(
    node("p", "book-subject", book.subject),
    node("h3", "book-title", book.title),
    node("p", "book-maker", [book.creator, book.year].filter(Boolean).join(" · ")),
  );
  const reading = progress[book.id];
  const access = book.catalogOnly ? (book.sourceUrl ? "Source link" : "Library lookup") : "Read in browser";
  details.append(node("p", "book-action", reading && !book.catalogOnly ? `Page ${reading.page} saved · Details →` : `${access} · Details →`));
  link.append(cover, details);
  const save = node("button", "save", "♡");
  save.type = "button";
  function updateSave() {
    const active = savedBooks.has(book.id);
    save.textContent = active ? "♥" : "♡";
    save.setAttribute("aria-pressed", String(active));
    save.setAttribute("aria-label", `${active ? "Remove from saved" : "Save"}: ${book.title}`);
  }
  updateSave();
  save.addEventListener("click", () => {
    toggleSaved(book.id);
    updateSave();
    if (afterSave) afterSave();
  });
  card.append(link, save);
  return card;
}
