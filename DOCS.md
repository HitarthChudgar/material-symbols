# Docs

A map of the repo for someone reading the code.

## TLDR

Figma runs two files: `code.js` and `ui.html`. Both are built from `src/`.

The UI is a small web page. It lets you pick icons, download Google’s files, and turn each icon into drawing data. The plugin side talks to Figma. It creates the page, the sections, and the components.

They talk by passing messages. The shapes of those messages live in `src/messages.ts`.

Start with `src/ui.ts` for the window, and `src/code.ts` for what lands in the file.

## What Figma actually loads

`manifest.json` points at `code.js` and `ui.html`. Those two files are the plugin. Edit `src/`, then run `npm run build`.

`scripts/build.mjs` bundles `src/code.ts` into `code.js`. It bundles `src/ui.ts`, drops that script into `src/ui.template.html`, and writes `ui.html`. The UI build leaves the script readable on purpose. Minifying it broke startup.

## The two halves

Figma keeps plugin code and plugin UI apart.

The UI can fetch, draw on a canvas, and load a font. It cannot create Figma nodes. `src/ui.ts` owns the window: categories, search, style controls, downloads, and drawing.

The plugin side can create pages and components. It cannot fetch Google’s files. `src/code.ts` owns the **Material Symbols Rounded** page, skip-or-redraw, layout, and Figma’s notifications.

Shared settings live in `src/config.ts`: download URLs, default size 24, weight 400, grade −25, and the page name.

## How Generate works

1. The UI tells the plugin to get ready, and sends the current size, weight, and grade.
2. The plugin opens or creates the icon page, notes which icons are already there with that same look, and replies with those names.
3. The UI downloads Google’s files if this session has not already done that. It keeps them in memory until the plugin closes.
4. Icons already on the page with the same look are sent back as description updates only.
5. If anything new needs drawing, the UI checks `home` against Google’s SVG for the current look. Then it draws the missing icons in batches of 40.
6. The plugin turns each drawing into a component with a **filled** switch, puts it in the right section, and lays the page out again if anything new was added.

Cancel sets a flag on both sides. The plugin shows **Stopped**.

## Where to look

| If you want to change… | Open |
| --- | --- |
| Window layout, colors, cards | `src/ui.template.html` |
| Search, selection, Generate button | `src/ui.ts` |
| Page, sections, skip, redraw | `src/code.ts` |
| Size, weight, grade, URLs | `src/config.ts` |
| Turning the font into drawings | `src/extract.ts` |
| The `home` check against Google | `src/validate.ts` |
| Category names | `src/categories.ts` |
| Icon descriptions | `src/tags.ts` |
| Messages between UI and plugin | `src/messages.ts` |

`src/category-data.ts` and `src/tag-data.ts` are fallback lists. The UI uses them until the live Google data arrives. Refresh them with `npm run update-categories` and `npm run update-tags`.

## How an icon gets drawn

Google ships Rounded as one font file. Each icon is a character in that file. `src/extract.ts` opens the font at the chosen size, weight, and grade, once for regular and once for filled. It asks the font for that character’s outline, then flips the vertical axis so the drawing sits correctly in Figma.

Filled is a separate outline from the same font, with fill turned on. In Figma those two outlines become one component with `filled=False` and `filled=True`.

The plugin stores the icon name, category, and style on each component. Style is saved as `size,weight,grade`. Older icons with no saved style are treated as the default look.

## Search and selection

The UI starts from the fallback name list, so Search works before Generate. When live category and keyword data arrive, search uses those.

A plain query ranks exact names first, then names that start with the query, then keyword matches. A query with commas is treated as a list of exact names. Those cards start unchecked.

The header button is one switch. It reads **Select all** until every item in the current list is checked, then **Clear**.

Search previews load the same Rounded font in the UI and follow the current size, weight, and grade.

## Checks

`npm run typecheck` uses two TypeScript projects. `tsconfig.json` is the plugin side and includes Figma’s types. `tsconfig.ui.json` is the UI and includes browser types.

`npm run validate` draws a handful of icons in Node and compares them with Google’s SVGs. Generate runs a smaller check: only `home`, regular and filled, and only when new icons need drawing.

## Questions

### Why is drawing done in the UI?

The UI can download the font and read outlines. The plugin side only receives finished drawing data and builds Figma nodes from it.

### Why skip icons that are already there?

A second Generate should be cheap. If the name is already on the page with the same look, the plugin refreshes the description and moves on. A different size, weight, or grade removes the old component and draws a new one.

### Why keep fallback category and keyword files?

The window should open with a full list even if Google is slow. Live data replaces the fallback once it arrives.

### Why check only `home` during Generate?

A full compare of every icon would slow every run. `home` is enough to catch a bad font read or a style mismatch before the plugin draws the rest. Use `npm run validate` when you want a wider check.

### What should I rebuild after an edit?

Anything in `src/`. Figma keeps using the last `code.js` and `ui.html` until you build and reload the plugin.

### How do we get the latest icons?

Generate asks Google for the current files. The URLs in `src/config.ts` point at the Rounded font and name list on GitHub’s `master` branch, plus Google Fonts categories and the keyword lines from the Material Symbols site. Stay online for that download.

The plugin does not check a version number, date, or fingerprint. A successful download is treated as current. The first Generate in an open plugin keeps that download in memory. Later Generates in the same session reuse it. Close the plugin and open it again to fetch again.

Search and the first category counts start from the fallback lists in `src/category-data.ts` and `src/tag-data.ts`. Those files are a snapshot. Refresh them with `npm run update-categories` and `npm run update-tags`, then rebuild, so the window matches Google before Generate runs.

Icons already on the page keep the drawing they were given. A later Generate refreshes descriptions and skips those icons when the look is the same. To pick up a changed drawing from Google, remove that icon from the page, or change size, weight, or grade and generate it again.

### How do we know it is always the latest?

We don’t, in the strict sense. The code never compares what it downloaded with a known release. It trusts the live URLs.

That is usually enough, because those URLs follow Google’s current `master` files and site data. It can still be behind if the plugin is still open from an earlier download, if Search is still on the snapshot lists, if a cache serves an older file, or if the icon is already on the page and Generate skips it.
