# Architecture

Blum Studio has three parts: an **engine** that owns the document format, a
**server** that stores designs and exposes them over HTTP and MCP, and a
**UI** (gallery and editor) that runs in the browser. Everything is
TypeScript.

```
MCP client ──stdio──▶ server/mcp ─────┐
                                      ├──▶ ui/engine (validate, apply ops, lint)
browser ─────HTTP────▶ server/routes ─┘
                                              │
                                              ▼
                            server/store.ts ◀──▶ designs/<id>.json
                                              │
                            server/export ──▶ Chromium ──▶ PNG / PDF
                            (same renderer as the browser: ui/render)
```

The engine is the single source of truth. The server and the browser both
import it, so an edit is validated the same way wherever it comes from.

## The document format

```json
{ "version": 1, "name": "…", "format": "story", "background": {…}, "items": […] }
```

- `format` is an id from `ui/engine/formats.ts` (story, post, print sizes), or
  `custom` with `width` and `height` in pixels.
- Each item has an `id`, a `type` (`text`, `shape`, `image`, `sticker`,
  `vector`, `photo`, `group`) and type-specific `props`. A `vector` holds an
  agent-drawn SVG that `ui/engine/vector.ts` checks against a strict allowlist.
- `x` and `y` are the item's **centre** in design pixels. `angle` is clockwise,
  in degrees.
- Colours are `#rrggbb` or `rgba(r,g,b,a)`.
- Group children are positioned relative to the group's centre.

A design of several pages (a flyer's two sides, a brochure, a deck) keeps them
in `pages`, in order, and has no top-level `background` and `items`:

```json
{ "version": 1, "name": "…", "format": "a5", "pages": [ { "background": {…}, "items": […] }, { … } ] }
```

- Every page has the design's format. A design holds 1 to 50 pages.
- A design of one page is always written the first way, so files made before
  pages existed are unchanged.
- An item id is unique on its page, not across the design.
- The engine, the check, the renderer and the editor work on **one page at a
  time**, taken out as a single-page design (`getPage`) and put back
  (`setPage`). Ops name their page; `add_page`, `remove_page` and `move_page`
  change the pages themselves.

## Repository layout

```
assets/        fonts, stickers, textures, photo catalogue, cut-out model
bin/           the published `blum-studio` entry point (studio, or `mcp` over stdio)
docs/          README images
examples/      the example designs; first launch copies them into the designs dir
scripts/       start, Chromium install, server build, end-to-end MCP check, font CSS and texture colour generators
server/        Node server: HTTP API, MCP server, storage, export
ui/            engine, renderer, gallery and editor
designs/       your designs (git-ignored) from a clone; the npm package uses `~/BlumStudio/designs/` (`BLUM_DESIGNS` overrides both)
```

## `ui/engine/`: the document engine

Pure TypeScript with no DOM. Runs in the browser and in Node.

| Path | Owns |
|---|---|
| `index.ts` | The public API. Everything outside the engine imports from here. |
| `errors.ts` | `EngineError`, the one error the engine throws on a bad design or op. |
| `model.ts`, `formats.ts` | Document types; page formats and safe margins. |
| `names.ts` | Rules for colour, shape, pattern and filter names. |
| `sources.ts` | The one image-source rule (media, bundled assets, remote, image data URIs), shared with the render. |
| `validate.ts` | Checks for items and whole documents. |
| `json/` | Reading and writing designs, with defaults. |
| `ops/op.ts`, `ops/apply.ts` | Parsing an op batch and applying it. |
| `ops/kinds/` | One file per op family: items, order, group, align, arrange, look. |
| `ops/fields/` | Field updates, one file per item type. |
| `ops/layout.ts`, `ops/lookup.ts` | Stacks and anchors; finding items and making ids. |
| `pages.ts` | Designs of several pages: taking a page out as a single-page design and putting it back, the page ops, and the rules of `pages`. |
| `geometry.ts` | Boxes and rotation. |
| `vector.ts` | The SVG workshop's allowlist: parses an agent's SVG, refuses anything but shapes, paint and transforms, and re-serialises a clean copy. |
| `lint/` | Colour maths and the design check with its care score (`texture-colours.ts` holds the measured mean of each paper texture). |
| `engine.test.ts`, `pages.test.ts`, `vector.test.ts`, `golden/` | The engine test suites and their fixtures. |

## `ui/render/`: the renderer

Turns a design into HTML. The gallery thumbnails, the editor canvas and the
PNG export all use it, so a design looks the same everywhere. Sizes use
container units, so a design scales with its box. It draws one page: given a
design of several, the first.

| Path | Owns |
|---|---|
| `render.ts` | `renderDesign`, the entry point. |
| `items/` | One file per item type. `item.ts` dispatches; `text-style.ts` holds what flat and curved text share; `photo.ts` also draws stickers and vectors (a vector is shown as an image, so it can never run code). |
| `shapes/` | Shapes as SVG, and lines with their caps and strokes. |
| `background/` | Page backgrounds and pattern tiles. |
| `colour.ts`, `util.ts`, `types.ts` | Colour validation, escaping and units, prop types. |
| `virtual-grid.ts` | Virtualized tile grid shared by the editor sticker panel and the Resources page. |
| `fonts.css`, `render.css` | Font faces (generated by `scripts/gen-font-css.mjs`) and base styles. |

## `ui/editor/`: the visual editor

Every edit goes through the engine as an op. Drags preview locally and commit
once, on release. The editor polls the design's modification time and reloads
when an agent changes it. It shows one page at a time: `state.doc` is the
whole design, `state.page` the page shown and `state.design` that page, which
every tool edits and draws.

| Path | Owns |
|---|---|
| `editor.ts` | Boot: builds the chrome, opens a design, wires the modules together. |
| `live.ts` | The open design's state and the chrome elements, set once at boot. |
| `state.ts`, `api.ts` | Editor state types; HTTP calls and the ordered save queue. |
| `commits.ts`, `render-loop.ts` | Applying edits locally then on the server; repainting. |
| `actions/` | Commands on the design, its pages, the selection and text style. `download.ts` is the PNG and PDF export with its choice of pages, shared with the Create session page. |
| `keyboard.ts`, `icons.ts` | Shortcuts; Lucide icons. |
| `chrome/` | Top bar, side rail, zoom, pager, sliders. |
| `canvas/` | Stage, viewport, rulers, selection overlay, workspace hit-testing. |
| `gestures/` | Pointer handling: `dispatch.ts` routes a press to move, resize, rotate, line, marquee or double-click. |
| `geometry/` | Boxes, snapping, angles, line handles. |
| `text/` | Measuring text and fitting it to its box. |
| `toolbar/` | The contextual toolbar, one file per section. |
| `panels/` | Side panels: text, shapes, stickers, images, background (the Canvas tab), layers, review, and agent (the design's Create conversation, continued from the editor). `photo-grid.ts` is the photo library and stock search, shared by images and background. |
| `overlays/` | Menus, context menu, dialogs (`dialogs.ts`: house confirm, prompt and pages to export), banner, inline text editing, start screen. |
| `styles/` | Editor CSS, one file per area. |

`toolbar/`, `panels/` and `overlays/` each have a `hooks.ts`. It holds the
callbacks the editor passes in at boot, so a section never imports the
editor back.

## `ui/gallery/`: the app pages

| Page | URL | Script |
|---|---|---|
| `create.html` | `/` | `create.ts`: prompt, formats, attached photos and documents (PDF, text), agent picker |
| `session.html` | `/create/<id>` | `session/`: the agent run, its live transcript, design previews and downloads. `chat.ts` is the conversation itself (stream, send, stop, agent, model, effort) and `attach.ts` its attached files, both shared with the editor's Agent panel |
| `designs.html` | `/designs` | `designs/`: `gallery.ts`, with `list.ts`, `cards.ts`, `thumbnails.ts`, `delete.ts`, `create-design.ts` |
| `resources.html` | `/resources` | `resources.ts` |
| `settings.html` | `/settings` | `settings.ts`: detect and connect AI agents |
| `getting-started.html` | `/getting-started` | `getting-started.ts` |

`designs/recents.ts` fills the sidebar's recent sessions on every page. `theme.css`
holds the colour and shape tokens shared with the editor. `styles/` has one
file per page, plus `shell.css` for the sidebar and buttons and `attach.css` for
attached files.

## `ui/cutout/`

Background removal with the U²-Net small model on onnxruntime-web. Used by
the editor's photo toolbar and, through Chromium, by the MCP `import_image`
tool.

## `server/`

| Path | Owns |
|---|---|
| `main.ts` | Boot, static files and the route table. Listens on `127.0.0.1:${BLUM_PORT}` (8092 by default). |
| `http.ts`, `paths.ts` | Request and response helpers; where designs, assets and builds live. |
| `version.ts` | The studio version, read from the root `package.json` (one source of truth). |
| `store.ts` | Reading, writing and listing designs, validated both ways, with a per-design write lock held across processes. |
| `download.ts` | Safe http(s) download: private addresses refused, redirects capped, 25 MB cap. |
| `histories.ts` | Undo and redo on disk, shared by HTTP and MCP. |
| `usage.ts` | Per-design agent usage estimate (calls, tokens, time, dollars), one sidecar in `designs/.usage/`, recorded by every MCP call. |
| `resources.ts` | Fonts, stickers, photos and masks, for both APIs. |
| `lint.ts` | The engine's design check, with text overflow measured on the real fonts and overlaps judged on the painted pixels. |
| `sessions.ts` | Create-page sessions, stored in `designs/.sessions/`. |
| `stock.ts` | Stock photo keys (Blum Assets, Pexels, Pixabay, Unsplash, in the user's `.env` next to the designs folder), search and stock-id resolution. |
| `blum-assets.ts` | Blum Assets, the Blum Labs image library, with the API key of an account (`BLUM_ASSETS_API_KEY`): search, `blum:<id>` resolution with licence and credit line. `BLUM_ASSETS_URL` points at another instance; its host is then the one exception to the download guard. |
| `routes/` | HTTP endpoints: designs, ops, media, export, resources, agents, stock, and `console/` for agent runs, their sessions and their attached files. |
| `mcp/main.ts` | The MCP server and its tool table. |
| `mcp/trust.ts`, `mcp/schemas.ts` | Argument checks shared by every tool (ids, paths, sticker refs); the input schemas of the tools. |
| `mcp/tools/` | Tool implementations, one file per group (`vector.ts` is the `draw_svg` workshop; `components.ts` is `draw_component` and `get_component`: the picture and its source, `component-<hash>.png` and `.json`, go to `media/`, and the design holds an ordinary image item whose colours do not follow the palettes; its texts become text items above it, except a logo's; `fit.ts` sets each text box touched by `apply_ops` to its measured height). |
| `mcp/compact.ts`, `mcp/item-examples.ts`, `mcp/component-items.ts` | Short text replies; one valid example per item type; the text items of a component, found again when it is moved or redrawn. |
| `export/` | One shared Chromium (downloaded on first launch or export, never with the install); PNG (one page), PDF (the pages asked for, all by default), text measurement, ink inspection (`ink.ts`: each item's painted pixels, for `check_design`), background removal, request guard, component drawing (`component.ts`: an agent's html, css and js drawn once in a page closed to the network; `component-texts.ts`: its texts, read in that page and left out of the picture). |
| `agents/` | Detecting and connecting AI agents (Claude Code, Codex, Antigravity, Muse, Claude Desktop, Cursor, Freebuff), and running Claude Code, Antigravity or Codex for the Create page (`console.ts`), with the models and efforts each one offers (`models.ts`). |
| `node.d.ts` | Minimal Node type declarations, so the server builds without `@types/node`. |
| `test/` | The server suite (`node:test`), one file per route group and MCP group, plus `csrf` (cross-site write guard), `mcp-templates` (examples refuse MCP writes), `mcp-errors` (one error shape, friendly messages) and `concurrency` (independent writers keep every item). |

`scripts/build-server.mjs` bundles the server into `server/dist/`: `server.js`,
`mcp.js` and `connect.js`.

## Security

- The server listens on `127.0.0.1` only.
- Routes that change state or start a process need the `X-Blum-Request: 1`
  header and a local `Origin`, which blocks requests from other websites.
- An agent process gets its prompt as a single argument, or on stdin for Codex
  (on Windows its npm command file runs through `cmd.exe`), never as text a
  shell reads. On the Create page, the agent may only use the Blum MCP tools
  and read the files attached to its messages.
- Every MCP argument and every HTTP body is validated before it reaches the
  engine or the disk.
