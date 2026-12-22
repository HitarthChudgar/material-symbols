"use strict";
(() => {
  // src/categories.ts
  var CATEGORIES = [
    { id: "Actions", label: "Actions" },
    { id: "Activities", label: "Activities" },
    { id: "Android", label: "Android" },
    { id: "Audio&Video", label: "Audio & Video" },
    { id: "Business", label: "Business" },
    { id: "Communicate", label: "Communicate" },
    { id: "Hardware", label: "Hardware" },
    { id: "Home", label: "Home" },
    { id: "Household", label: "Household" },
    { id: "Images", label: "Images" },
    { id: "Maps", label: "Maps" },
    { id: "Privacy", label: "Privacy" },
    { id: "Social", label: "Social" },
    { id: "Text", label: "Text" },
    { id: "Transit", label: "Transit" },
    { id: "Travel", label: "Travel" },
    { id: "UI actions", label: "UI actions" }
  ];
  var CATEGORY_IDS = CATEGORIES.map((category) => category.id);
  var CATEGORY_LABELS = new Map(CATEGORIES.map((category) => [category.id, category.label]));
  function displayCategory(id) {
    return CATEGORY_LABELS.get(id) ?? id;
  }

  // src/config.ts
  var PAGE_NAME = "Material Symbols Rounded";
  var ICON_SIZE = 24;
  var PLUGIN_DATA_KEY = "materialSymbolsRounded";
  var PLUGIN_CATEGORY_KEY = "materialSymbolsCategory";
  var STORAGE_KEY = "materialSymbols.selectedCategories";
  var MODE_STORAGE_KEY = "materialSymbols.mode";
  var GRID = {
    columns: 10,
    originX: 48,
    originY: 48,
    sectionPad: 40,
    sectionGap: 64,
    setWidth: 56,
    setHeight: 24,
    gapX: 28,
    gapY: 28,
    variantGap: 8
  };

  // src/code.ts
  figma.showUI(__html__, { width: 280, height: 480, themeColors: true });
  var imported = 0;
  var skipped = 0;
  var total = 0;
  var cancelled = false;
  var page = null;
  var existingNames = /* @__PURE__ */ new Set();
  var catalog = {};
  var notifyHandle = null;
  var lastNotifyAt = 0;
  figma.ui.onmessage = async (message) => {
    try {
      if (message.type === "ready") {
        const selectedCategories = await readSelectedCategories();
        const mode = await readMode();
        post({ type: "init", selectedCategories, mode });
        return;
      }
      if (message.type === "resize") {
        figma.ui.resize(280, 480);
        return;
      }
      if (message.type === "settings") {
        await figma.clientStorage.setAsync(STORAGE_KEY, message.categories);
        await figma.clientStorage.setAsync(MODE_STORAGE_KEY, message.mode);
        return;
      }
      if (message.type === "cancel") {
        figma.closePlugin();
        return;
      }
      if (message.type === "cancel-generate") {
        cancelled = true;
        clearNotify();
        post({ type: "cancelled" });
        return;
      }
      if (message.type === "error") {
        clearNotify();
        figma.notify(message.message, { error: true });
        post({ type: "error", message: message.message });
        return;
      }
      if (message.type === "ui-progress") {
        notifyProgress(message.label, message.current, message.total);
        return;
      }
      if (message.type === "generate-start") {
        cancelled = false;
        imported = 0;
        skipped = 0;
        total = message.total;
        catalog = message.catalog;
        page = await getOrCreatePage();
        await figma.setCurrentPageAsync(page);
        existingNames = collectExistingIconNames(page);
        migrateLooseIcons(page);
        normalizeFilledProperties(page);
        notifyProgress("Setting up the page\u2026", 0, total);
        post({
          type: "progress",
          label: "Setting up the page\u2026",
          current: 0,
          total
        });
        return;
      }
      if (message.type === "import-batch") {
        if (cancelled) {
          post({ type: "cancelled" });
          return;
        }
        if (!page) {
          throw new Error("The icon page isn't ready. Try again.");
        }
        for (const icon of message.icons) {
          if (cancelled) {
            break;
          }
          if (existingNames.has(icon.name)) {
            skipped += 1;
            updateIconDescription(page, icon);
            continue;
          }
          createIconComponentSet(page, icon);
          existingNames.add(icon.name);
          imported += 1;
        }
        const processed = imported + skipped;
        notifyProgress("Adding icons\u2026", processed, total);
        post({
          type: "batch-done",
          processed,
          total
        });
        return;
      }
      if (message.type === "import-complete") {
        if (cancelled) {
          post({ type: "cancelled" });
          return;
        }
        if (!page) {
          throw new Error("The icon page isn't ready. Try again.");
        }
        layoutLibrary(page);
        await figma.setCurrentPageAsync(page);
        const sections = page.children.filter((node) => node.type === "SECTION");
        if (sections.length > 0) {
          figma.viewport.scrollAndZoomIntoView(sections.slice(0, 3));
        }
        clearNotify();
        figma.notify(completeMessage(imported, skipped));
        figma.commitUndo();
        post({
          type: "complete",
          imported,
          skipped,
          total
        });
      }
    } catch (error) {
      const messageText = error instanceof Error ? error.message : "Couldn't add the icons. Try again.";
      clearNotify();
      figma.notify(messageText, { error: true });
      post({ type: "error", message: messageText });
    }
  };
  async function readSelectedCategories() {
    const stored = await figma.clientStorage.getAsync(STORAGE_KEY);
    if (!Array.isArray(stored)) {
      return null;
    }
    return stored.filter((value) => typeof value === "string");
  }
  async function readMode() {
    const stored = await figma.clientStorage.getAsync(MODE_STORAGE_KEY);
    return stored === "search" || stored === "categories" ? stored : null;
  }
  async function getOrCreatePage() {
    await figma.loadAllPagesAsync();
    const existing = figma.root.children.find((child) => child.name === PAGE_NAME);
    if (existing) {
      await existing.loadAsync();
      return existing;
    }
    const created = figma.createPage();
    created.name = PAGE_NAME;
    return created;
  }
  function collectExistingIconNames(targetPage) {
    const names = /* @__PURE__ */ new Set();
    for (const node of targetPage.findAll((child) => child.type === "COMPONENT_SET")) {
      names.add(node.name);
    }
    return names;
  }
  function migrateLooseIcons(targetPage) {
    const loose = targetPage.children.filter(
      (node) => node.type === "COMPONENT_SET"
    );
    for (const set of loose) {
      const category = catalog[set.name] || set.getPluginData(PLUGIN_CATEGORY_KEY) || "UI actions";
      getOrCreateSection(targetPage, category).appendChild(set);
    }
  }
  function updateIconDescription(targetPage, icon) {
    for (const node of targetPage.findAll(
      (child) => child.type === "COMPONENT_SET" && child.name === icon.name
    )) {
      if (node.type === "COMPONENT_SET") {
        node.description = icon.description;
      }
    }
  }
  function createIconComponentSet(targetPage, icon) {
    const regular = createVariantComponent(icon.name, false, icon.regularPath);
    const filled = createVariantComponent(icon.name, true, icon.filledPath);
    const section = getOrCreateSection(targetPage, icon.category);
    section.appendChild(regular);
    section.appendChild(filled);
    const componentSet = figma.combineAsVariants([regular, filled], section);
    componentSet.name = icon.name;
    componentSet.description = icon.description;
    componentSet.setPluginData(PLUGIN_DATA_KEY, icon.name);
    componentSet.setPluginData(PLUGIN_CATEGORY_KEY, icon.category);
    layoutFilledVariants(componentSet);
  }
  function createVariantComponent(iconName, filled, pathData) {
    const svg = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 -960 960 960" fill="none">',
      `<path d="${escapeXml(pathData)}" fill="#1C1B1F"/>`,
      "</svg>"
    ].join("");
    const importedNode = figma.createNodeFromSvg(svg);
    importedNode.name = iconName;
    const component = figma.createComponentFromNode(importedNode);
    component.name = filled ? "filled=True" : "filled=False";
    component.fills = [];
    component.resizeWithoutConstraints(ICON_SIZE, ICON_SIZE);
    component.clipsContent = false;
    component.setPluginData(PLUGIN_DATA_KEY, iconName);
    for (const child of component.findAll()) {
      if (child.type === "FRAME") {
        child.fills = [];
      }
    }
    return component;
  }
  function getOrCreateSection(targetPage, category) {
    const label = displayCategory(category);
    const existing = targetPage.children.find(
      (node) => node.type === "SECTION" && node.name === label
    );
    if (existing) {
      return existing;
    }
    const section = figma.createSection();
    section.name = label;
    targetPage.appendChild(section);
    return section;
  }
  function normalizeFilledProperties(targetPage) {
    for (const node of targetPage.findAll((child) => child.type === "COMPONENT_SET")) {
      if (node.type !== "COMPONENT_SET") {
        continue;
      }
      for (const variant of node.children) {
        if (variant.type !== "COMPONENT") {
          continue;
        }
        if (variant.name === "Fill=Regular" || variant.name === "filled=False") {
          variant.name = "filled=False";
        }
        if (variant.name === "Fill=Filled" || variant.name === "filled=True") {
          variant.name = "filled=True";
        }
      }
      layoutFilledVariants(node);
    }
  }
  function layoutFilledVariants(componentSet) {
    for (const variant of componentSet.children) {
      if (variant.type !== "COMPONENT") {
        continue;
      }
      variant.y = 0;
      variant.x = variant.name === "filled=True" ? ICON_SIZE + GRID.variantGap : 0;
    }
    componentSet.resizeWithoutConstraints(GRID.setWidth, GRID.setHeight);
  }
  function layoutLibrary(targetPage) {
    migrateLooseIcons(targetPage);
    normalizeFilledProperties(targetPage);
    let y = GRID.originY;
    const orderedLabels = [
      ...CATEGORIES.map((category) => category.label),
      ...CATEGORY_IDS.filter((id) => !CATEGORIES.some((category) => category.id === id))
    ];
    for (const label of orderedLabels) {
      const section = targetPage.children.find(
        (node) => node.type === "SECTION" && node.name === label
      );
      if (!section) {
        continue;
      }
      const sets = section.children.filter((node) => node.type === "COMPONENT_SET").sort((a, b) => a.name.localeCompare(b.name));
      if (sets.length === 0) {
        section.remove();
        continue;
      }
      sets.forEach((set, index) => {
        const column = index % GRID.columns;
        const row = Math.floor(index / GRID.columns);
        set.x = GRID.sectionPad + column * (GRID.setWidth + GRID.gapX);
        set.y = GRID.sectionPad + row * (GRID.setHeight + GRID.gapY);
      });
      const columns = Math.min(GRID.columns, sets.length);
      const rows = Math.ceil(sets.length / GRID.columns);
      const width = GRID.sectionPad * 2 + columns * GRID.setWidth + Math.max(0, columns - 1) * GRID.gapX;
      const height = GRID.sectionPad * 2 + rows * GRID.setHeight + Math.max(0, rows - 1) * GRID.gapY;
      section.resizeWithoutConstraints(width, height);
      section.x = GRID.originX;
      section.y = y;
      y += height + GRID.sectionGap;
    }
  }
  function completeMessage(importedCount, skippedCount) {
    if (importedCount === 0) {
      return "Those icons are already on the page";
    }
    const added = importedCount === 1 ? "Added 1 icon" : `Added ${importedCount} icons`;
    if (skippedCount === 0) {
      return added;
    }
    return skippedCount === 1 ? `${added}. 1 was already there` : `${added}. ${skippedCount} were already there`;
  }
  function notifyProgress(label, current, totalCount) {
    const now = Date.now();
    if (now - lastNotifyAt < 350 && current !== totalCount && current !== 0) {
      return;
    }
    lastNotifyAt = now;
    const suffix = totalCount > 1 ? ` \xB7 ${Math.min(current, totalCount)}/${totalCount}` : "";
    clearNotify();
    notifyHandle = figma.notify(`${label}${suffix}`, { timeout: Infinity });
  }
  function clearNotify() {
    notifyHandle?.cancel();
    notifyHandle = null;
  }
  function escapeXml(value) {
    return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function post(message) {
    figma.ui.postMessage(message);
  }
})();
