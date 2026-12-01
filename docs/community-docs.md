# Community docs pages

A community publishes docs by adding Markdown files to the repo. There is no editor, upload or on-chain publishing.

## Where pages live

```
ui/src/content/communities/<node id>/<page>.txt
```

- The folder name is the community's node id (a lowercase UUID), not its slug. Pages therefore stay with the community when its slug or parent changes. Find the id at `/admin/nodes/<id>`.
- The file holds Markdown but uses the `.txt` extension.
- The filename is the page slug: lowercase letters, digits and single hyphens, for example `getting-started.txt`.
- An optional numeric prefix sets the order: `01-welcome.txt` is served as `/n/<slug>/docs/welcome`. Pages without a prefix sort after numbered ones, then by slug.
- The title is the first heading. The description for link previews is the first paragraph.

## Links between pages

Use absolute links such as `/n/<slug>/docs/welcome`. Relative links break because the numeric prefix is not part of the URL.

## Routes

- `/n/<slug>/docs` lists the community's pages.
- `/n/<slug>/docs/<page>` renders one page.
- Unknown communities and unknown pages show not-found. The Docs link on `/n/<slug>` appears only when the community has at least one page.

## Loading

Page text is loaded lazily, one chunk per page, only for the page being visited. It is not part of the shared bundle. Only the file paths, which contain the node ids, are in the shared bundle.

## Tests

Unit and route tests inject fixtures by mocking `@/lib/community-docs-source`. Do not commit placeholder pages under `ui/src/content/communities/`.

The real-host regression test (`tests/regression/browser/specs/community-docs.spec.ts`) needs real files because pages are bundled at build time. Its fixtures live in `tests/regression/fixtures/community-docs/<node id>/`. `tests/regression/lib/start-stack.mjs` copies them into `ui/src/content/communities/` before the UI builds and removes exactly those files when the stack exits. The node ids start with `00000496-` and are git-ignored in the content folder, so a leftover from a killed run is never committed.
