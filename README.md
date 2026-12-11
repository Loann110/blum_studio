<p align="center">
  <img src="assets/brand/logo.svg" width="96" height="96" alt="A bloom: four grey petals around an amber square">
</p>

<h1 align="center">Blum Studio</h1>

<p align="center">
  <b>Ask your AI agent for a design. Get a file you can edit, not a picture.</b>
</p>

<p align="center">
  Blum Studio is an MCP server with a visual editor. Your agent lays out a real page with real text,<br>
  looks at it, checks it and exports it. You open the same file and change anything you like.
</p>

<p align="center">
  <img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-2b2f36?style=flat-square">
  <img alt="Node.js 20+" src="https://img.shields.io/badge/node-20%2B-2b2f36?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="Works with any MCP client" src="https://img.shields.io/badge/agents-any%20MCP%20client-f0a33a?style=flat-square">
  <a href="https://github.com/Loann110/blum_studio/actions/workflows/ci.yml">
    <img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Loann110/blum_studio/ci.yml?branch=main&style=flat-square&logo=github&label=CI">
  </a>
  <img alt="Runs locally" src="https://img.shields.io/badge/runs-offline-2f4f7f?style=flat-square">
  <a href="https://www.npmjs.com/package/blum-studio"><img alt="npm downloads per month" src="https://img.shields.io/npm/dm/blum-studio?style=flat-square&logo=npm&label=downloads&color=2b2f36"></a>
  <a href="https://hol.org/registry/plugins/loann110%2Fblum_studio"><img alt="Trust score on the HOL Registry" src="https://img.shields.io/endpoint?url=https%3A%2F%2Fhol.org%2Fapi%2Fregistry%2Fbadges%2Fplugin%3Fslug%3Dloann110%252Fblum_studio%26metric%3Dtrust%26style%3Dflat-square%26label%3DHOL%2520trust"></a>
</p>

<p align="center">
  <img src="docs/showcase.webp" width="100%" alt="The sixteen example designs: a headphone story, a dog day care post, a magazine cover, a chocolate cake post, an Amalfi travel story, an exhibition flyer, a drift night banner, an open air cinema poster, a club night post, an aperitivo post, two CVs, a ramen menu, a pitch deck, a wedding invitation and a flower fair post">
  <br>
  <sub>The sixteen examples that ship with Blum Studio. Every one is an editable file you can open, change and export.</sub>
</p>

```sh
npx blum-studio
```

<p align="center">
  Node.js 20 is the only requirement, with no account to create. Your design files stay on your disk.<br>
  <a href="#try-it-for-free">You can try it without paying for an AI plan.</a> API keys are optional: they only add <a href="#stock-photos">stock photo search</a>.
</p>

<p align="center">
  <a href="#get-started"><b>Get started</b></a> ·
  <a href="#why-not-an-image-generator">Why</a> ·
  <a href="#works-with-any-agent">Supported agents</a> ·
  <a href="#built-for-agents">MCP tools</a> ·
  <a href="ARCHITECTURE.md">Architecture</a>
</p>

## Why not an image generator?

An image generator hands you pixels. When the date is wrong or a word is misspelt, the only fix is another prompt, and the next picture is a different one. Blum Studio gives your agent the tools a designer works with, so what comes back is a layout.

<p align="center">
  <img src="docs/layers.webp" width="100%" alt="A dog day care post, then the same post taken apart into its layers: background, shapes, title, photo cut-out, badge and address">
  <br>
  <sub>One design, taken apart. The title is text, the beagle is a photo you can swap, and the badge moves on its own.</sub>
</p>

| | Image generator | Blum Studio |
|---|---|---|
| **Text** | Painted into the image | Real text in real fonts, spelt the way you wrote it |
| **A change** | Prompt again and hope | Every element is a layer: retype it, move it, swap the photo |
| **Size** | A fixed ratio | The exact page: story, post, A4, US Letter or any size |
| **Print** | A bitmap | A vector PDF with selectable text |
| **Quality** | You judge by eye | The agent measures contrast and overflow before it exports |

It is free and open source, and it runs on the agent you already use: no second subscription and no image credits.

## What you get

<table>
  <tr>
    <td width="25%" valign="top">
      <h3>An MCP server</h3>
      22 tools for Claude, Codex, Antigravity, Cursor or any MCP client, from the terminal or the desktop app you already use.
    </td>
    <td width="25%" valign="top">
      <h3>An editor</h3>
      Open any design and its layers, refine the agent's work, or make your own with snapping, photo masks, cut-outs, curved text, patterns and filters. Ask an agent for the next change without leaving it.
    </td>
    <td width="25%" valign="top">
      <h3>A design check</h3>
      Contrast against the pixels behind each text, overflow with the real fonts, safe zones, and a care score from 0 to 100.
    </td>
    <td width="25%" valign="top">
      <h3>Screen and print</h3>
      Stories, posts, CVs, A3 to A6, US Letter, DL flyers or any size, on one page or several. PNG and vector PDF.
    </td>
  </tr>
</table>

And the material to build with: 59 font families, 3,700 stickers and icons, 145 photos, 12 textures and sixteen example designs.

## From your terminal

Blum Studio is not an app you have to learn: it is a set of tools your agent calls. Connect it once, then ask in plain words, in Freebuff, Codex, Antigravity, Claude Code or any MCP client:

> An A3 poster for our open air cinema, with a reel as the moon.<br>
> Put the title on one line, and add that it is free.<br>
> Export it for the printer.

The agent draws the page, looks at a preview, fixes what it sees and exports the file.

<p align="center">
  <img src="docs/terminal.webp" width="100%" alt="An illustration of a terminal with Freebuff, Codex and Antigravity tabs: three prompts ask for an open air cinema poster, the agent calls Blum Studio tools (create_design, draw_svg, apply_ops, preview, check_design, export_pdf), and the finished poster is shown on the right">
  <br>
  <sub>An illustration of the steps, not a recording. The poster is one of the examples.</sub>
</p>

### Try it for free

Blum Studio costs nothing, and you do not need a paid AI plan to use it now and then. Three agents have a free way in:

| Agent | What is free | Where you ask |
|---|---|---|
| [Freebuff](https://freebuff.com) | The whole agent: it is paid for by ads, with no subscription | Its terminal or its desktop app |
| [Codex](https://developers.openai.com/codex/pricing) | An allowance with a free ChatGPT account | Your terminal, or Blum's Create page |
| [Antigravity](https://antigravity.google/docs/plans) | An allowance that refills every week | Your terminal, or Blum's Create page |

Use a bit of each. When one runs out, go on with another: your designs are files on your disk, so any agent can open the one you started. On the Create page, the next agent gets the conversation too. For a few designs a week, the free allowances are usually enough. Each service sets its own limits and can change them, so check its page.

## How it works

1. **Describe it and add your files.** Ask your agent wherever you already use it: in the terminal with Claude Code or Codex, in Cursor, in Claude Desktop, or on Blum's own Create page. On Create, choose the agent (Claude Code, Antigravity or Codex), its model and how much effort it puts in, and attach your photos or documents: the agent places the images in the design and reads the documents for context (Codex reads text files, not PDFs).
2. **Watch it get built.** The agent creates the design, places the photo, sets the type, then looks at a preview and fixes what it sees. The editor and the gallery follow every change live. Keep asking in the same conversation, on Create or in the editor's **Agent** panel, attach more files to any message, and switch to another model, effort or agent whenever you like: the next agent gets the conversation and goes on from the same design, for example when a free quota runs out.
3. **Take it from there.** Open the same design in the editor, change anything, upload more images if you like, and export PNG or a print-ready PDF. When a design has several pages, you choose which ones to export. A Create conversation has both exports too.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/app-create.webp" width="100%" alt="The Create page with a prompt for a dog day care post, an attached photo and brand notes, and the choice of agent, model, effort and format">
      <br><sub><b>Create:</b> describe your design, attach your files, then pick the agent, its model and a format.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/app-editor.webp" width="100%" alt="The editor with the dog day care post open, its layers listed and its title selected">
      <br><sub><b>Editor:</b> every agent edit stays a layer you can select and change.</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/app-designs.webp" width="100%" alt="The Designs gallery showing the example designs in story, post, poster, flyer, CV and slide formats">
  <br>
  <sub>The gallery refreshes live while an agent works.</sub>
</p>

## It checks its own work

An agent that cannot see its page ships white text on a pale photo. Blum Studio gives it eyes and a second opinion: `preview` returns the rendered page as an image, and `check_design` reads the same pixels and reports what a careful designer would catch.

- **Contrast**, measured on what is really behind the letters, a photo included.
- **Overflow**, measured with the real fonts, so a title that wraps past its box is found before the export.
- **Safe zones** for each format, such as the bars a story hides, and text too small to read on a phone or once printed.
- **Layout**: texts on top of each other, a text covered by a picture, more than two font families.

Each finding names the item and the number that was measured, and the whole design gets a care score from 0 to 100. The editor's Review panel shows the same findings for the designs you make by hand.

## Not just social posts

Text-heavy documents are first-class: columns, bullet lists, justified paragraphs, real fonts measured for overflow, and a vector PDF at the exact page size. A design can hold several pages (the two sides of a flyer, a brochure, a deck): the agent builds them page by page, and the PDF holds them all. Both CVs below are examples you can open and make your own.

<p align="center">
  <img src="docs/cvs.webp" width="80%" alt="Two A4 CVs made with Blum Studio: an art director CV with a portrait on a coral header, and a backend engineer CV with a dark sidebar and key figures">
  <br>
  <sub>Two A4 CVs, exported as print-ready PDFs with selectable text.</sub>
</p>

## The MCP server and its editor

- **The MCP server** is the heart of Blum Studio: any agent that speaks MCP can create, check, preview and export designs.
- **The editor** runs in your browser, with no account and nothing to upload. Open any saved design to inspect its layers and adjust it, or create a new design entirely by hand. Your designs are JSON files: `designs/` from sources, `~/BlumStudio/designs/` with `npx blum-studio` (`BLUM_DESIGNS` overrides both).

Both work at the same time on the same design. Each design has a write lock, and the editor reloads when an agent changes the file.

## Works with any agent

Blum Studio is a standard MCP server over stdio. It is not tied to one model or one app.

| Agent | How to connect |
|---|---|
| Claude Code | One click in **Settings**, or `npm run connect` |
| Claude Desktop | One click in **Settings**, or `npm run connect` |
| Codex CLI | One click in **Settings**, or `npm run connect` |
| Antigravity CLI | One click in **Settings**, or `npm run connect` |
| Muse | One click in **Settings**, or `npm run connect` |
| Freebuff, in the terminal or its desktop app | One click in **Settings**, or `npm run connect` |
| Cursor | One click in **Settings**, or `npm run connect` |
| Windsurf, Gemini CLI, VS Code and other MCP clients | Add the server to the client's MCP config (below) |

Restart the agent once it is connected. For any other client, add the server to the client's MCP config:

```json
{
  "mcpServers": {
    "blum-studio": {
      "command": "npx",
      "args": ["-y", "blum-studio", "mcp"]
    }
  }
}
```

From sources, point the client at `server/dist/mcp.js` with `BLUM_ROOT` set to the Blum Studio folder instead.

The `preview` tools return images, so the agent can look at its own work. Clients that can't show images still get every other tool.

## Built for agents

The MCP server gives an agent what a designer needs: a way to look at its work, a design check, and rules worth following.

| Tool | What it does |
|---|---|
| `overview`, `style_guide`, `api_info` | Read first: the design rules, and complete examples of every item. |
| `list_formats`, `create_design` | Pick a page size and start a design, of one page or several. |
| `apply_ops`, `undo`, `redo` | Edit a page in validated batches: add, update, group, align, background. Add, copy, move and remove pages. |
| `get_design`, `list_designs`, `delete_draft` | Read and manage designs. |
| `preview`, `preview_board` | Look at a page, zoom into a region, or see every page side by side. |
| `check_design`, `polish_score` | Find contrast, overflow and layout problems, on every page. |
| `list_resources`, `import_image` | Fonts, stickers, photos and [stock images](#stock-photos); import an image and cut out its subject. |
| `draw_svg` | **SVG workshop**: draw an icon or a custom shape as an editable vector, checked against a strict allowlist, and get a preview back in the same call. |
| `draw_component`, `get_component` | **Component workshop**: draw what items cannot express (a chart, a perforated ticket, a woven pattern) from HTML, CSS and JavaScript, offline, and read its source back to change it. Its texts become text items you can edit, above the picture; only a logo keeps its lettering drawn. The rest is a picture: its colours do not follow the palettes. |
| `export_png`, `export_pdf` | Export at the page's real size: one page as PNG, every page in one PDF. |

Every argument is validated. A bad call gets back a message that says what to fix, never a crash.

## Get started

Requires **Node.js 20 or newer**. Nothing else: no Python, no compiler, no account.

```sh
npx blum-studio
```

This starts the studio at `http://127.0.0.1:8092/` and opens it in your browser. Your designs live in `~/BlumStudio/designs/`, and Chromium for exports downloads on first launch (one-time, about 170 MB). Set `BLUM_PORT` to use another port, `BLUM_DESIGNS` to move your designs, and `BLUM_NO_OPEN=1` to skip opening the browser.

From sources, for development:

```sh
git clone https://github.com/Loann110/blum_studio && cd blum_studio
npm run setup     # install and build (Chromium downloads on first launch or export)
npm start         # open http://127.0.0.1:8092/
npm run connect   # optional: register the MCP server in every agent found on this machine
```

Then connect your agent from the **Settings** page, or see [Works with any agent](#works-with-any-agent).

To work on the code, see [CONTRIBUTING.md](CONTRIBUTING.md) and [ARCHITECTURE.md](ARCHITECTURE.md).

## Stock photos

You and your agents can search four image services, each with a free key: you in the editor, under **Images** and **Canvas**, agents with their tools. Paste a key in **Settings > Stock photos**. A service without a key is simply not searched.

| Service | Where the key comes from | Images |
|---|---|---|
| [Blum Assets](https://assets.blummaker.com) | [assets.blummaker.com/account](https://assets.blummaker.com/account): sign in with Google and make one | Photos, textures, icons and artwork under open licences. Some ask for a credit line. |
| Pexels | [pexels.com/api](https://www.pexels.com/api/) | Photos, no attribution needed |
| Pixabay | [pixabay.com/api/docs](https://pixabay.com/api/docs/) | Photos, no attribution needed |
| Unsplash | [unsplash.com/oauth/applications](https://unsplash.com/oauth/applications): make an application and copy its Access Key | Photos, credited to the photographer. 50 requests an hour with a new key. |

`list_resources('photos', 'coffee')` returns the matches of every service that has a key, Blum Assets first, as `blum:<id>`, `pexels:<id>`, `pixabay:<id>` and `unsplash:<id>`. `import_image` (or a click in the editor) stores the one you pick in the design's media, with its credit next to the file. When the licence asks for a credit line, `import_image` returns it so the agent can print it on the design, and the editor shows it to you. Unsplash asks apps to show its photos from its own address: they are not copied, so a design that uses one needs a connection, and their background cannot be removed.

Settings writes the keys to a `.env` file next to your designs folder (the repo root for a clone, `~/BlumStudio/.env` for an install). You can also copy `.env.example` and fill it in. That file is never committed, and a key never leaves the server. To use your own instance of Blum Assets, add its address to the same file: `BLUM_ASSETS_URL=http://localhost:5173`.

## Status

> [!IMPORTANT]
> Blum Studio is young. The editor, the MCP server and the exports are tested, but expect rough edges.
> - Every MCP agent can design through Blum. The in-app Create page launches Claude Code, Antigravity or Codex, the CLIs it can limit to the Blum tools for one run. The others are asked from their own window.
> - It runs on your machine and listens on `127.0.0.1` only. It is not built to be exposed on a network.

**Photos.** The photo catalogue and one example CV use images hosted on [Unsplash](https://unsplash.com), so they need a connection the first time they load. Searching and importing [stock images](#stock-photos) needs one too. Everything else works offline.

## Roadmap

- **Now, 0.0.2:** fixes, and the best design for the fewest tokens. Animation will ask more of an agent, so each design has to be cheap first.
- **Next, 0.0.3:** 2D animation. Blum Studio becomes a 2D design MCP server for motion as well as pages: short videos for YouTube Shorts and Instagram, and real PowerPoint slides with transitions and effects.

None of 0.0.3 is available yet.

## License and credits

Blum Studio is licensed under the [GNU Affero General Public License v3.0 or later](LICENSE). If you run a modified version as a network service, you must offer its source to its users.

Fonts (SIL OFL), stickers (Microsoft Fluent Emoji, Tabler Icons, Open Doodles, Kenney), the U²-Net cut-out model and the npm packages keep their own licences. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

<br>

<p align="center">
  <img src="assets/brand/logo.svg" width="28" alt="">
  <br>
  <sub>Made with Blum Studio, by its authors and contributors.</sub>
</p>
