# Yerma's Library

A browser library app with an animated reading room, PDF.js, search, bookmarks, and reading notes.

This repository starts with empty catalogs. Run npm ci and npm run build to build the static shell. To use your own collection locally, place PDFs in a sibling Literature of an Engineer directory, run python build_catalog.py and python prepare_collection.py with pypdfium2 and Pillow installed, then run npm start.

For cloud hosting, a populated catalog needs a public PDF origin in R2_PUBLIC_BASE_URL. Keep catalog data, credentials, and books outside this source repository. The media audit, resumable uploader, and range and browser verification scripts are included for use with a separately provisioned archive.

Mozilla PDF.js is bundled with its distribution licenses in site/vendor/pdfjs.
