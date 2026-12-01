import { node } from "/shared.js";

const squashWhitespace = (value) => value.replace(/\s+/gu, " ").trim();

function searchableText(items) {
  return squashWhitespace(items.map((item) => item.str == null ? "" : item.str + (item.hasEOL ? "\n" : " ")).join("")
    .replace(/(\p{L})-\s*\n\s*(?=\p{L})/gu, "$1"));
}

export function setupReaderSearch({ pdf, showResults, jumpTo }) {
  const form = document.querySelector("#book-search");
  const input = document.querySelector("#find-query");
  const status = document.querySelector("#find-status");
  const list = document.querySelector("#find-results");
  const clear = document.querySelector("#find-clear");
  const cached = new Map();
  let generation = 0;
  let lastQuery;

  async function textAt(number) {
    if (!cached.has(number)) {
      const page = await pdf.getPage(number);
      cached.set(number, searchableText((await page.getTextContent()).items));
    }
    return cached.get(number);
  }

  function resultButton(page, text, matches) {
    const first = matches[0];
    const start = Math.max(0, first.index - 54);
    const end = Math.min(text.length, first.index + first[0].length + 74);
    const button = node("button", "find-result");
    button.type = "button";
    const headline = node("strong", "", `Page ${page} · ${matches.length} ${matches.length === 1 ? "match" : "matches"}`);
    const snippet = node("span", "find-snippet");
    snippet.append(start ? "…" : "", text.slice(start, first.index), node("mark", "", first[0]),
      text.slice(first.index + first[0].length, end), end < text.length ? "…" : "");
    button.append(headline, snippet);
    button.addEventListener("click", () => jumpTo(page));
    const item = node("li");
    item.append(button);
    return item;
  }

  async function find(query) {
    const turn = ++generation;
    lastQuery = query;
    list.replaceChildren();
    status.textContent = "Searching the book…";
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
    let pagesWithText = 0;
    let found = 0;
    let matchedPages = 0;
    let failedPages = 0;
    for (let page = 1; page <= pdf.numPages && turn === generation; page++) {
      let text;
      try { text = await textAt(page); }
      catch { failedPages++; }
      if (turn !== generation) return;
      if (text) {
        pagesWithText++;
        const matches = [...text.matchAll(pattern)];
        if (matches.length) {
          found += matches.length;
          matchedPages++;
          list.append(resultButton(page, text, matches));
        }
      }
      if (page % 16 === 0) {
        status.textContent = `Searched ${page} of ${pdf.numPages} pages · ${found} matches`;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    if (turn !== generation) return;
    if (found) status.textContent = `${found} ${found === 1 ? "match" : "matches"} on ${matchedPages} ${matchedPages === 1 ? "page" : "pages"}.`;
    else if (!pagesWithText && !failedPages) status.textContent = "This PDF has no searchable text. Scanned pages need OCR.";
    else status.textContent = "No matches in the searchable text.";
    if (failedPages) status.append(` Could not search ${failedPages} ${failedPages === 1 ? "page" : "pages"}.`);
  }

  function clearResults() {
    generation++;
    lastQuery = undefined;
    list.replaceChildren();
    status.textContent = "Enter a word or phrase to search this book.";
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    showResults();
    const query = squashWhitespace(input.value);
    if (!query) clearResults();
    else if (query !== lastQuery) find(query);
  });
  input.addEventListener("input", () => {
    if (squashWhitespace(input.value) !== lastQuery) clearResults();
  });
  clear.addEventListener("click", () => { input.value = ""; clearResults(); input.focus(); });
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
      event.preventDefault();
      input.focus();
      input.select();
    }
  });
  for (const control of form.querySelectorAll("input, button")) control.disabled = false;
  clear.disabled = false;
}
