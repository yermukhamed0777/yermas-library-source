"""Audit local PDFs and preserved DjVu files without modifying them."""

import hashlib
import json
from pathlib import Path

import pypdfium2 as pdfium

ROOT = Path(__file__).resolve().parent
ARCHIVE = (ROOT.parent / "Literature of an Engineer").resolve()
DJVU = ROOT.parent / "New books for olympiad physics"
records, failures = [], []
seen = {}


def add(title, file, key, kind, pages=None):
    try:
        if kind == "pdf":
            with pdfium.PdfDocument(file) as pdf:
                if len(pdf) != pages:
                    raise ValueError("PDF page count differs from catalog")
                for number in {0, len(pdf) - 1}:
                    page = pdf[number]
                    try:
                        thumb = page.render(scale=min(0.3, 150 / max(page.get_size())))
                        thumb.close()
                    finally:
                        page.close()
        with file.open("rb") as stream:
            checksum = hashlib.file_digest(stream, "sha256").hexdigest()
        row = dict(title=title, path=str(file), key=key, bytes=file.stat().st_size,
                   sha256=checksum, kind=kind)
        records.append(row)
        seen.setdefault(checksum, []).append({"title": title, "path": str(file)})
    except Exception as error:
        failures.append({"title": title, "path": str(file), "error": str(error)})


catalog = json.loads((ROOT / "catalog.json").read_bytes())
by_stem = {}
for book in catalog:
    file = (ARCHIVE / book["file"]).resolve()
    if not file.is_relative_to(ARCHIVE):
        failures.append({"title": book["title"], "path": str(file), "error": "Path outside archive"})
        continue
    by_stem.setdefault(file.stem.casefold(), []).append(book)
    add(book["title"], file, f"books/{book['id']}.pdf", "pdf", book["pages"])

for file in sorted(DJVU.rglob("*")):
    if not file.is_file() or file.suffix.lower() not in {".djv", ".djvu"}:
        continue
    matches = by_stem.get(file.stem.casefold(), [])
    if len(matches) != 1:
        failures.append({"title": file.name, "path": str(file), "error": "Ambiguous or missing reader PDF"})
        continue
    book = matches[0]
    add(book["title"], file, f"originals/{book['id']}{file.suffix.lower()}", "djvu")

duplicates = [items for items in seen.values() if len(items) > 1]
result = {"records": records, "failures": failures, "duplicates": duplicates,
          "bytes": sum(item["bytes"] for item in records)}
(ROOT / "r2-inventory.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"{len(records)} files audited, {result['bytes'] / 1e9:.3f} GB, "
      f"{len(failures)} failures, {len(duplicates)} duplicate groups.")
if failures or len(records) != len(catalog) + 13:
    raise SystemExit(1)
