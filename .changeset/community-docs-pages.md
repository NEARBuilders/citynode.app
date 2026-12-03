---
"ui": minor
---

Communities can publish docs pages. Pages live in `ui/src/content/communities/<node id>/<page>.txt` as Markdown, with the title taken from the first heading, the slug from the filename and an optional `01-` prefix for ordering. They are served at `/n/<slug>/docs` and `/n/<slug>/docs/<page>` with a page title and link preview on the server, and the community page shows a Docs link only when the community has pages. Each page's text is its own lazy chunk, loaded only when that page is visited, and pages stay with their community when its slug or parent changes.
