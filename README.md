# Yerma's Library

A browser library app with an animated reading room, PDF.js, search, bookmarks, and reading notes.

This repository starts with empty catalogs. Run npm ci and npm run build to build the static shell. To use your own collection locally, place PDFs in a sibling Literature of an Engineer directory, run python build_catalog.py and python prepare_collection.py with pypdfium2 and Pillow installed, then run npm start.

For cloud hosting, use an authenticated deployment and a private object store. Keep your catalog, credentials and books outside the public source repository.

Mozilla PDF.js is bundled with its distribution licenses in site/vendor/pdfjs.
