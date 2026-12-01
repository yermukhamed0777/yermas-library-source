"""Import audited PDF copies from the Olympiad inbox and a DjVu conversion directory."""

import argparse
import hashlib
import json
from pathlib import Path
import shutil

from build_catalog import PROJECT, LIBRARY, make_record


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def save_json(file, value):
    pending = file.with_suffix(".tmp")
    pending.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    pending.replace(file)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--converted", type=Path, required=True)
    args = parser.parse_args()

    local_index = PROJECT / "catalog.json"
    release_index = PROJECT / "release" / "library.json"
    old = json.loads(local_index.read_bytes())
    release = json.loads(release_index.read_bytes())
    seen = {digest(LIBRARY / book["file"]): book["file"] for book in old}
    newly_listed = []
    duplicate = []
    missing = []
    for original in sorted(args.source.rglob("*")):
        if not original.is_file() or original.suffix.lower() not in {".pdf", ".djvu", ".djv"}:
            continue
        source = original if original.suffix.lower() == ".pdf" else args.converted / original.with_suffix(".pdf").name
        if not source.is_file():
            missing.append(original.name)
            continue
        signature = digest(source)
        if signature in seen:
            duplicate.append({"source": original.name, "existing": seen[signature]})
            continue
        name = original.stem.lower()
        if "digital sat" in name:
            folder = "Exam preparation"
        elif any(term in name for term in ("demidovich", "демидович", "письменный", "пиьсменный", "number_theo")):
            folder = "Mathematics"
        else:
            folder = "Olympiad physics"
        target = LIBRARY / folder / source.name
        target.parent.mkdir(exist_ok=True)
        if target.exists() and digest(target) != signature:
            target = target.with_name(f"{target.stem} [{signature[:8]}].pdf")
        if not target.exists():
            shutil.copyfile(source, target)
        try:
            record = make_record(target, {})
        except Exception as error:
            missing.append(f"{original.name}: {error}")
            continue
        seen[signature] = record["file"]
        newly_listed.append(record)
        metadata = {key: value for key, value in record.items() if key not in {"file", "cover"}}
        release.append({**metadata, "factStatus": "needs fact"})

    save_json(local_index, old + newly_listed)
    save_json(release_index, release)
    save_json(PROJECT / "olympiad-import-audit.json",
              {"added": [item["title"] for item in newly_listed], "duplicates": duplicate, "pending": missing})
    print(f"{len(newly_listed)} new entries, {len(duplicate)} matching files, {len(missing)} pending, {len(old) + len(newly_listed)} total.")


if __name__ == "__main__":
    main()
