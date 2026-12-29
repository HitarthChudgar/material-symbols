# Material Symbols

A Figma plugin that adds Google’s Material Symbols to your file as real vector icons.

Each icon is Rounded and comes with a filled switch. Size, weight, and grade start at 24 px, 400, and −25. You can change those three, or reset them, then generate. You can drop in whole categories, search for a few names, or paste a comma-separated list. Search shows a preview of each icon.

The built plugin files are already here, so you can import it as-is. For a map of the code, see [DOCS.md](DOCS.md).

## Use it

1. In Figma, open **Plugins → Development → Import plugin from manifest…**
2. Choose `manifest.json` in this folder.
3. Run **Material Symbols**.
4. Pick categories, or switch to **Search**, then click **Generate**. In Search you can also paste names separated by commas, like `home, search, settings`, then select the ones you want.

The plugin makes a page called **Material Symbols Rounded**. Icons sit in sections that match Google’s categories. Each icon’s description is the same keyword line Google shows on the Material Symbols site. Icons with no description there are left blank. Run it again and it skips icons that are already on that page, and refreshes those descriptions.

Stay online the first time. The plugin downloads the current icon set from Google.

## Develop

```bash
npm install
npm run build
```

Reload the plugin in Figma after a build.

```bash
npm run watch
npm run typecheck
npm run lint
npm run validate
npm run update-categories
npm run update-tags
```

`validate` checks a handful of icons against Google’s own drawings.

## Source

Icons come from [Material Symbols](https://github.com/google/material-design-icons).
