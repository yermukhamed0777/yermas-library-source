"""Index the existing PDF collection and make small cover previews."""

import hashlib
import json
import re
from pathlib import Path
from urllib.parse import unquote

import pypdfium2 as pdfium

from book_notes import AUTHORS, TOPICS


PROJECT = Path(__file__).resolve().parent
LIBRARY = PROJECT.parent / "Literature of an Engineer"
COVERS = PROJECT / "site" / "covers"
SUBJECTS = {
    "Materials & manufacturing": ["Materials Science and Engineering", "Materials Sustainability"],
    "Mechanical & systems": ["Mechanical Engineering", "Systems Engineering", "Measurement and Instrumentation"],
    "Chemical engineering": ["Chemical Engineering"],
    "Physics": ["Physics"],
    "Olympiad physics": ["Olympiad physics"],
    "Exam preparation": ["Exam preparation"],
    "Mathematics": ["Calculus (Single and Multivariable)", "Complex Variable Analysis", "Differential Equation", "Discrete Mathematics", "Engineering Mathematics", "Linear Algebra", "Numerical Methods", "Probability and Statistics"],
    "Electronics & robotics": ["Arduino (Robotics)", "Basic Electronics", "DC Circuits Analysis", "Electronic Communications", "Signals and Systems"],
    "Computing": ["Computer Architecture", "Computer Networking", "Computer Vision", "Cyber Security", "Data Analytics", "Data Structures and Algorithms", "Machine Learning", "Programming", "Theory of Computer Science"],
}
FEATURED = {
    "OpenStax - Additive Manufacturing Essentials": 1,
    "Lord et al - Strength of Materials": 2,
    "Baker and Haynes - Engineering Statics": 3,
    "University Physics Vol1 (OpenStax)": 4,
    "Lienhard and Lienhard - A Heat Transfer Textbook": 5,
}
DISPLAY = {
    "Materials_Science_and_Engineering_AN_INT (2)": ("Materials Science and Engineering: An Introduction", "William D. Callister Jr. and David G. Rethwisch"),
    "University Physics Vol1 (OpenStax)": ("University Physics, Volume 1", "Samuel J. Ling, Jeff Sanny and William Moebs"),
    "NIST TN 1297 - Measurement Uncertainty": ("Measurement Uncertainty", "Barry N. Taylor and Chris E. Kuyatt · NIST"),
    "Oman - 3,000 Solved Problems in Physics (Schaum's Solved Problems) (Schaum's Solved Problems Series)": ("How to Solve Physics Problems", "Robert Oman and Daniel Oman"),
    "Structure and Properties of Aluminium Alloys": ("Structure and Properties of Aluminium Alloys", "Franc Zupanič (editor)"),
    "Thomas' Calculus 13th": ("Thomas’ Calculus, 13th Edition", "George B. Thomas Jr., revised by Maurice D. Weir and Joel Hass"),
    "Thomas Calculus 13th [Solutions]": ("Thomas’ Calculus, 13th Edition — Solutions Manual", "Companion to George B. Thomas Jr., Maurice D. Weir and Joel Hass"),
}
ADDED_YEARS = {
    "Baker and Haynes - Engineering Statics": "2026",
    "Lord et al - Strength of Materials": "2026",
    "NASA - Systems Engineering Handbook Rev 2": "2016",
    "NIST TN 1297 - Measurement Uncertainty": "1994",
    "Kuphaldt - Lessons in Industrial Instrumentation": "2016",
    "Lamm and Jarboe - Chemical Engineering Separations": "2021",
    "Verret et al - Foundations of Chemical and Biological Engineering I": "2020",
}


def recorded_years():
    audit = LIBRARY / "Edition Audit.md"
    if not audit.is_file():
        return {}
    return {
        unquote(path): match.group()
        for path, date in re.findall(r"\]\(<([^>]+\.pdf)>\)\s*\|\s*([^|]+)", audit.read_text(encoding="utf-8"), re.I)
        if (match := re.search(r"\b(?:19|20)\d{2}\b", date))
    }


def heading(text):
    return re.sub(r"\s+", " ", text).strip(" .–-\t")


def meaningful(label, title):
    return (
        5 <= len(label) <= 150
        and any(character.isalpha() for character in label)
        and label.casefold() != title.casefold()
        and not re.match(r"^(cover|front matter|title\s*page|copyright|isbn|contents|table of contents|list of (?:symbols|figures|tables)|preface|foreword|dedication|acknowledg|about (?:the|this)|index|bibliography|references|licensing|scan\d|binder\d|chapter\s+\d+\s*$|(?:part|section)\s+[ivx0-9]+\s*$)", label, re.I)
    )


def book_contents(pdf, stem, title):
    if stem in TOPICS:
        return [{"title": topic} for topic in TOPICS[stem]], "Reading topics"

    by_level = {}
    chapters = []
    for mark in pdf.get_toc():
        if mark.level > 4:
            continue
        label = heading(mark.get_title())
        if not meaningful(label, title):
            continue
        dest = mark.get_dest()
        page = dest.get_index() if dest else None
        entry = {"title": label}
        if page is not None and 0 <= page < len(pdf):
            entry["page"] = page + 1
        by_level.setdefault(mark.level, []).append(entry)
        if re.match(r"^(?:chapter|module|lesson)\s*\d+\b", label, re.I):
            chapters.append(entry)

    if len(chapters) >= 4:
        candidates = chapters
    else:
        candidates = next((entries for entries in by_level.values() if len(entries) >= 4), [])

    distinct = list({entry["title"].casefold(): entry for entry in candidates}.values())[:14]
    if len(distinct) >= 3:
        return distinct, "From the PDF bookmarks"

    printed = []
    reading_contents = False
    for index in range(min(20, len(pdf))):
        page = pdf[index]
        text_page = page.get_textpage()
        try:
            lines = text_page.get_text_range().splitlines()
        finally:
            text_page.close()
            page.close()
        reading_contents |= any(re.match(r"^(?:table of )?contents\b", heading(line), re.I) for line in lines)
        if not reading_contents:
            continue
        for line in lines:
            match = re.match(r"^(.+?)\s*(?:\.{2,}|(?:\.\s+){2,}|\s{2,})\s*\d+\s*$", line.strip())
            if match or re.match(r"^(?:chapter|module)\s*\d+\b", line.strip(), re.I):
                label = heading(match.group(1) if match else line)
                if meaningful(label, title) and label not in printed:
                    printed.append(label)
        if len(printed) >= 10:
            break
    return ([{"title": label} for label in printed[:12]], "From the printed contents") if printed else ([], None)


def describe(title, entries, kind, subject):
    topics = []
    for entry in entries[:3]:
        label = re.sub(r"^(?:(?:chapter|part|module|lesson)\s*)?\d+(?:\.\d+)*[. :–-]+", "", entry["title"], flags=re.I)
        topics.append(label.rstrip("."))
    if topics:
        overview = topics[0] if len(topics) == 1 else ", ".join(topics[:-1]) + " and " + topics[-1]
        return f"{kind} covering {overview}."
    return f"{title} is a {subject.lower()} title in the collection. Use the reader to inspect its pages."


def make_record(file, dates):
    relative = file.relative_to(LIBRARY).as_posix()
    directory = relative.split("/")[0] if "/" in relative else "Materials Science and Engineering"
    subject = next((name for name, folders in SUBJECTS.items() if directory in folders), "General reference")
    creator, separator, title = file.stem.partition(" - ")
    title, creator = DISPLAY.get(file.stem, (title.strip(), creator.strip()) if separator else (file.stem, ""))
    solutions = "[solution" in file.stem.casefold() or "solutions manual" in title.casefold()
    creator = re.sub(r"^\[solutions?\]\s*", "", creator, flags=re.I)
    creator = AUTHORS.get(creator, creator)
    if solutions and "solution" not in title.casefold():
        title += " — Solutions manual"
    identifier = hashlib.sha256(relative.encode()).hexdigest()[:20]
    cover = COVERS / f"{identifier}.webp"
    pdf = pdfium.PdfDocument(file)
    try:
        pages = len(pdf)
        pdf_author = heading(pdf.get_metadata_dict().get("Author") or "")
        if creator and len(creator.split()) == 1 and 5 < len(pdf_author) < 105 and creator.casefold() in pdf_author.casefold():
            creator = pdf_author
        elif not creator and 5 < len(pdf_author) < 105 and not re.search(r"admin|unknown|www\.|pdf|@", pdf_author, re.I):
            creator = pdf_author
        entries, source = book_contents(pdf, file.stem, title)
        if not cover.is_file():
            page = pdf[0]
            try:
                bitmap = page.render(scale=310 / max(page.get_size()))
                try:
                    image = bitmap.to_pil().convert("RGB")
                    image.save(cover, "WEBP", quality=81)
                finally:
                    bitmap.close()
            finally:
                page.close()
    finally:
        pdf.close()
    description = describe(title, entries, "A solutions companion" if solutions else "A book", subject)
    return dict(id=identifier, file=relative, title=title, creator=creator, subject=subject,
                topic=directory, year=dates.get(relative) or ADDED_YEARS.get(file.stem), pages=pages,
                featured=FEATURED.get(file.stem), cover=f"/covers/{cover.name}", description=description,
                contents=entries, contentsSource=source)


def main():
    COVERS.mkdir(exist_ok=True)
    dates = recorded_years()
    books = [make_record(file, dates) for file in sorted(LIBRARY.rglob("*"))
             if file.is_file() and file.suffix.casefold() == ".pdf"]
    temporary = PROJECT / "catalog.tmp"
    temporary.write_text(json.dumps(books, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(PROJECT / "catalog.json")
    print(f"Indexed {len(books)} PDFs from {LIBRARY.name}.")


if __name__ == "__main__":
    main()
