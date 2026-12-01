"""Render the private reader's stills and audit the PDF editions in place."""

import hashlib
import json
from pathlib import Path

import pypdfium2


PROJECT = Path(__file__).resolve().parent
ARCHIVE = (PROJECT.parent / "Literature of an Engineer").resolve()
CATALOG = json.loads((PROJECT / "catalog.json").read_text(encoding="utf-8"))
FIRST = PROJECT / "site" / "first-pages"
COVERS = PROJECT / "site" / "covers"
FIRST.mkdir(exist_ok=True)
COVERS.mkdir(exist_ok=True)
records = []
failures = []
by_digest = {}


def save_webp(bitmap, target, max_size):
    image = bitmap.to_pil().convert("RGB")
    image.thumbnail(max_size)
    pending = target.with_suffix(".webp.tmp")
    image.save(pending, "WEBP", quality=80, method=4)
    pending.replace(target)


for book in CATALOG:
    book_id = book["id"]
    filename = (ARCHIVE / book["file"]).resolve()
    try:
        if not filename.is_relative_to(ARCHIVE) or not filename.is_file():
            raise ValueError("The catalog entry does not resolve to a PDF in the archive.")
        with filename.open("rb") as source:
            digest = hashlib.file_digest(source, "sha256").hexdigest()
        with pypdfium2.PdfDocument(filename) as pdf:
            if len(pdf) != book["pages"]:
                raise ValueError(f"The PDF has {len(pdf)} pages and the catalog reports {book['pages']}.")
            first = pdf[0]
            last = pdf[len(pdf) - 1]
            try:
                bitmap = first.render(scale=min(2.0, 1050 / max(first.get_size())))
                end = last.render(scale=min(.3, 160 / max(last.get_size())))
                end.close()
                try:
                    save_webp(bitmap, FIRST / f"{book_id}.webp", (760, 1050))
                    if not (COVERS / f"{book_id}.webp").is_file():
                        save_webp(bitmap, COVERS / f"{book_id}.webp", (300, 405))
                finally:
                    bitmap.close()
            finally:
                first.close()
                last.close()
        records.append({"id": book_id, "sha256": digest, "bytes": filename.stat().st_size})
        by_digest.setdefault(digest, []).append({"title": book["title"], "path": str(filename)})
    except Exception as error:
        failures.append({"title": book["title"], "path": str(filename), "error": str(error)})

duplicates = [entries for entries in by_digest.values() if len(entries) > 1]
report = {"cataloged": len(CATALOG), "readable": len(records), "failures": failures, "duplicates": duplicates}
(PROJECT / "collection-audit.json").write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
(PROJECT / "release" / "collection.json").write_text(json.dumps(records, indent=2) + "\n", encoding="utf-8")
print(f"Audited {len(CATALOG)} PDFs: {len(records)} readable, {len(failures)} failures, {len(duplicates)} duplicate groups.")
if failures:
    raise SystemExit(1)
