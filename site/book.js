import { enableDownload, loadBooks, node, progress, readUrl, savedBooks, toggleSaved } from "/shared.js";
import { recordOpen } from "/personal.js";

const id = new URLSearchParams(location.search).get("id");
const status = document.querySelector("#book-status");

try {
  const book = (await loadBooks()).find((record) => record.id === id);
  if (!book) throw new Error("Book not found");
  recordOpen(book.id);

  document.title = `${book.title} · Yerma's Library`;
  if (book.cover) {
    const cover = document.querySelector("#detail-cover");
    cover.src = book.cover;
    cover.hidden = false;
  } else {
    const coverTitle = document.querySelector("#detail-cover-title");
    coverTitle.textContent = book.title;
    coverTitle.hidden = false;
    coverTitle.parentElement.classList.add("catalog-cover");
  }
  document.querySelector("#detail-subject").textContent = book.subject;
  document.querySelector("#detail-title").textContent = book.title;
  document.querySelector("#detail-description").textContent = book.description;
  document.querySelector("#detail-author").textContent = book.creator || "Unconfirmed";
  document.querySelector("#detail-year").textContent = book.year || "Unconfirmed";
  document.querySelector("#detail-pages").textContent = book.pages.toLocaleString();

  if (book.catalogOnly) {
    const lookup = document.querySelector("#detail-lookup");
    lookup.href = `https://search.worldcat.org/search?${new URLSearchParams({ q: book.title })}`;
    lookup.hidden = false;
    document.querySelector("#book-access").hidden = false;
    if (book.sourceUrl) {
      const source = document.querySelector("#detail-source");
      source.href = book.sourceUrl;
      source.textContent = book.sourceLabel || "Open source";
      source.hidden = false;
    }
  } else {
    const read = document.querySelector("#detail-read");
    read.href = readUrl(id);
    if (progress[id]) read.textContent = `Continue on page ${progress[id].page}`;
    read.hidden = false;
    const download = document.querySelector("#detail-download");
    enableDownload(download, book);
    download.hidden = false;
  }
  if (book.license && book.licenseUrl) {
    const attribution = document.querySelector("#book-license");
    const terms = node("a", "", book.license);
    terms.href = book.licenseUrl;
    const source = node("a", "", "Original source");
    source.href = book.sourceUrl;
    attribution.append(terms, " · ", source);
    attribution.hidden = false;
  }
  const save = document.querySelector("#detail-save");
  const updateSave = () => {
    save.setAttribute("aria-pressed", String(savedBooks.has(id)));
    save.textContent = savedBooks.has(id) ? "Saved" : "Save book";
  };
  updateSave();
  save.addEventListener("click", () => { toggleSaved(id); updateSave(); });

  const items = document.querySelector("#detail-contents");
  document.querySelector("#contents-source").textContent = book.contentsSource || "The contents are available to inspect in the reader.";
  for (const part of book.contents || []) {
    const entry = node("li");
    if (part.page && !book.catalogOnly) {
      const link = node("a", "chapter-link", part.title);
      link.href = readUrl(id, part.page);
      link.append(node("span", "chapter-page", `Page ${part.page} →`));
      entry.append(link);
    } else entry.textContent = part.title;
    items.append(entry);
  }
  items.hidden = !items.children.length;
  document.querySelector("#book-profile").hidden = false;
  status.hidden = true;
} catch {
  status.textContent = "The details for this book are unavailable. Return to the library to choose another title.";
}
