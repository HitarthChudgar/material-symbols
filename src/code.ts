/// <reference types="@figma/plugin-typings" />

import { CATEGORIES, CATEGORY_IDS, displayCategory } from './categories';
import {
  DEFAULT_ICON_STYLE,
  GRID,
  PAGE_NAME,
  PLUGIN_CATEGORY_KEY,
  PLUGIN_DATA_KEY,
  PLUGIN_STYLE_KEY,
  MODE_STORAGE_KEY,
  STORAGE_KEY,
  componentSetSize,
  normalizeIconStyle,
  parseStyleKey,
  styleKey,
  stylesMatch,
  type IconStyle,
} from './config';
import {
  isExtractedIcon,
  type DescriptionUpdate,
  type ExtractedIcon,
  type ImportIcon,
  type PluginToUiMessage,
  type UiToPluginMessage,
} from './messages';

figma.showUI(__html__, { width: 280, height: 480, themeColors: true });

type GenerateRun = {
  imported: number;
  skipped: number;
  total: number;
  cancelled: boolean;
  migrated: boolean;
  page: PageNode;
  style: IconStyle;
  existing: Map<string, ComponentSetNode>;
  sections: Map<string, SectionNode>;
};

let run: GenerateRun | null = null;
let notifyHandle: NotificationHandler | null = null;
let lastNotifyAt = 0;

figma.ui.onmessage = async (message: UiToPluginMessage) => {
  try {
    if (message.type === 'ready') {
      const selectedCategories = await readSelectedCategories();
      const mode = await readMode();
      post({ type: 'init', selectedCategories, mode });
      return;
    }

    if (message.type === 'resize') {
      figma.ui.resize(280, 480);
      return;
    }

    if (message.type === 'settings') {
      await figma.clientStorage.setAsync(STORAGE_KEY, message.categories);
      await figma.clientStorage.setAsync(MODE_STORAGE_KEY, message.mode);
      return;
    }

    if (message.type === 'cancel') {
      figma.closePlugin();
      return;
    }

    if (message.type === 'cancel-generate') {
      if (run) {
        run.cancelled = true;
      }
      clearNotify();
      figma.notify('Stopped');
      post({ type: 'cancelled' });
      return;
    }

    if (message.type === 'error') {
      resetRun();
      clearNotify();
      figma.notify(message.message, { error: true });
      post({ type: 'error', message: message.message });
      return;
    }

    if (message.type === 'ui-progress') {
      notifyProgress(message.label, message.current, message.total);
      return;
    }

    if (message.type === 'prepare-generate') {
      const page = await getOrCreatePage();
      await figma.setCurrentPageAsync(page);
      const style = normalizeIconStyle(message.style);
      run = {
        imported: 0,
        skipped: 0,
        total: 0,
        cancelled: false,
        migrated: false,
        page,
        style,
        existing: indexExistingIcons(page),
        sections: indexSections(page),
      };
      run.migrated = migrateLooseIcons(run);
      post({
        type: 'generate-ready',
        existingNames: matchingStyleNames(run),
      });
      return;
    }

    if (message.type === 'generate-start') {
      const current = requireRun();
      if (current.cancelled) {
        post({ type: 'cancelled' });
        return;
      }
      current.total = message.total;
      current.style = normalizeIconStyle(message.style);
      notifyProgress('Setting up the page…', 0, current.total);
      post({
        type: 'progress',
        label: 'Setting up the page…',
        current: 0,
        total: current.total,
      });
      return;
    }

    if (message.type === 'import-batch') {
      const current = requireRun();
      if (current.cancelled) {
        post({ type: 'cancelled' });
        return;
      }

      for (const icon of message.icons) {
        if (current.cancelled) {
          break;
        }
        importIcon(current, icon);
      }

      const processed = current.imported + current.skipped;
      notifyProgress('Adding icons…', processed, current.total);
      post({
        type: 'batch-done',
        processed,
        total: current.total,
      });
      return;
    }

    if (message.type === 'import-complete') {
      const current = requireRun();
      if (current.cancelled) {
        post({ type: 'cancelled' });
        return;
      }

      if (current.imported > 0 || current.migrated) {
        layoutLibrary(current);
        await figma.setCurrentPageAsync(current.page);
        const sections = current.page.children.filter((node) => node.type === 'SECTION');
        if (sections.length > 0) {
          figma.viewport.scrollAndZoomIntoView(sections.slice(0, 3));
        }
      }

      clearNotify();
      figma.notify(completeMessage(current.imported, current.skipped));
      figma.commitUndo();

      post({
        type: 'complete',
        imported: current.imported,
        skipped: current.skipped,
        total: current.total,
      });
      resetRun();
    }
  } catch (error) {
    const messageText = error instanceof Error ? error.message : "Couldn't add the icons. Try again.";
    resetRun();
    clearNotify();
    figma.notify(messageText, { error: true });
    post({ type: 'error', message: messageText });
  }
};

function requireRun(): GenerateRun {
  if (!run) {
    throw new Error("The icon page isn't ready. Try again.");
  }
  return run;
}

function resetRun(): void {
  run = null;
}

async function readSelectedCategories(): Promise<string[] | null> {
  const stored = await figma.clientStorage.getAsync(STORAGE_KEY);
  if (!Array.isArray(stored)) {
    return null;
  }
  return stored.filter((value): value is string => typeof value === 'string');
}

async function readMode(): Promise<'categories' | 'search' | null> {
  const stored = await figma.clientStorage.getAsync(MODE_STORAGE_KEY);
  return stored === 'search' || stored === 'categories' ? stored : null;
}

async function getOrCreatePage(): Promise<PageNode> {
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

function indexExistingIcons(targetPage: PageNode): Map<string, ComponentSetNode> {
  const existing = new Map<string, ComponentSetNode>();
  for (const node of targetPage.findAll((child) => child.type === 'COMPONENT_SET')) {
    if (node.type === 'COMPONENT_SET') {
      existing.set(node.name, node);
    }
  }
  return existing;
}

function indexSections(targetPage: PageNode): Map<string, SectionNode> {
  const sections = new Map<string, SectionNode>();
  for (const node of targetPage.children) {
    if (node.type === 'SECTION') {
      sections.set(node.name, node);
    }
  }
  return sections;
}

function migrateLooseIcons(current: GenerateRun): boolean {
  const loose = current.page.children.filter(
    (node): node is ComponentSetNode => node.type === 'COMPONENT_SET',
  );
  for (const set of loose) {
    const category = set.getPluginData(PLUGIN_CATEGORY_KEY) || 'UI actions';
    getOrCreateSection(current, category).appendChild(set);
    current.existing.set(set.name, set);
  }
  return loose.length > 0;
}

function matchingStyleNames(current: GenerateRun): string[] {
  const names: string[] = [];
  for (const [name, node] of current.existing) {
    if (stylesMatch(readIconStyle(node), current.style)) {
      names.push(name);
    }
  }
  return names;
}

function readIconStyle(node: ComponentSetNode): IconStyle {
  return parseStyleKey(node.getPluginData(PLUGIN_STYLE_KEY)) ?? DEFAULT_ICON_STYLE;
}

function importIcon(current: GenerateRun, icon: ImportIcon): void {
  const existing = current.existing.get(icon.name);
  if (existing && stylesMatch(readIconStyle(existing), current.style)) {
    current.skipped += 1;
    updateIconDescription(existing, icon);
    return;
  }
  if (!isExtractedIcon(icon)) {
    current.skipped += 1;
    return;
  }
  if (existing) {
    existing.remove();
  }
  const created = createIconComponentSet(current, icon);
  current.existing.set(icon.name, created);
  current.imported += 1;
}

function updateIconDescription(node: ComponentSetNode, icon: DescriptionUpdate): void {
  node.description = icon.description;
}

function createIconComponentSet(current: GenerateRun, icon: ExtractedIcon): ComponentSetNode {
  const regular = createVariantComponent(icon.name, false, icon.regularPath, current.style.size);
  const filled = createVariantComponent(icon.name, true, icon.filledPath, current.style.size);
  const section = getOrCreateSection(current, icon.category);

  section.appendChild(regular);
  section.appendChild(filled);

  const componentSet = figma.combineAsVariants([regular, filled], section);
  componentSet.name = icon.name;
  componentSet.description = icon.description;
  componentSet.setPluginData(PLUGIN_DATA_KEY, icon.name);
  componentSet.setPluginData(PLUGIN_CATEGORY_KEY, icon.category);
  componentSet.setPluginData(PLUGIN_STYLE_KEY, styleKey(current.style));

  layoutFilledVariants(componentSet, current.style.size);
  return componentSet;
}

function createVariantComponent(
  iconName: string,
  filled: boolean,
  pathData: string,
  size: number,
): ComponentNode {
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 -960 960 960" fill="none">`,
    `<path d="${escapeXml(pathData)}" fill="#1C1B1F"/>`,
    '</svg>',
  ].join('');

  const importedNode = figma.createNodeFromSvg(svg);
  importedNode.name = iconName;

  const component = figma.createComponentFromNode(importedNode);
  component.name = filled ? 'filled=True' : 'filled=False';
  component.fills = [];
  component.resizeWithoutConstraints(size, size);
  component.clipsContent = false;
  component.setPluginData(PLUGIN_DATA_KEY, iconName);

  for (const child of component.findAll()) {
    if (child.type === 'FRAME') {
      child.fills = [];
    }
  }

  return component;
}

function getOrCreateSection(current: GenerateRun, category: string): SectionNode {
  const label = displayCategory(category);
  const existing = current.sections.get(label);
  if (existing) {
    return existing;
  }

  const section = figma.createSection();
  section.name = label;
  current.page.appendChild(section);
  current.sections.set(label, section);
  return section;
}

function normalizeFilledProperties(current: GenerateRun): void {
  for (const node of current.existing.values()) {
    for (const variant of node.children) {
      if (variant.type !== 'COMPONENT') {
        continue;
      }
      if (variant.name === 'Fill=Regular' || variant.name === 'filled=False') {
        variant.name = 'filled=False';
      }
      if (variant.name === 'Fill=Filled' || variant.name === 'filled=True') {
        variant.name = 'filled=True';
      }
    }
    layoutFilledVariants(node, readIconStyle(node).size);
  }
}

function layoutFilledVariants(componentSet: ComponentSetNode, size: number): void {
  for (const variant of componentSet.children) {
    if (variant.type !== 'COMPONENT') {
      continue;
    }
    variant.y = 0;
    variant.x = variant.name === 'filled=True' ? size + GRID.variantGap : 0;
  }
  const bounds = componentSetSize(size);
  componentSet.resizeWithoutConstraints(bounds.width, bounds.height);
}

function layoutLibrary(current: GenerateRun): void {
  migrateLooseIcons(current);
  normalizeFilledProperties(current);
  current.sections = indexSections(current.page);

  let y = GRID.originY;
  const orderedLabels = [
    ...CATEGORIES.map((category) => category.label),
    ...CATEGORY_IDS.filter((id) => !CATEGORIES.some((category) => category.id === id)),
  ];

  for (const label of orderedLabels) {
    const section = current.sections.get(label);
    if (!section) {
      continue;
    }

    const sets = section.children
      .filter((node): node is ComponentSetNode => node.type === 'COMPONENT_SET')
      .sort((a, b) => a.name.localeCompare(b.name));

    if (sets.length === 0) {
      section.remove();
      current.sections.delete(label);
      continue;
    }

    const columnWidth = Math.max(...sets.map((set) => set.width));
    const rowHeight = Math.max(...sets.map((set) => set.height));

    sets.forEach((set, index) => {
      const column = index % GRID.columns;
      const row = Math.floor(index / GRID.columns);
      set.x = GRID.sectionPad + column * (columnWidth + GRID.gapX);
      set.y = GRID.sectionPad + row * (rowHeight + GRID.gapY);
    });

    const columns = Math.min(GRID.columns, sets.length);
    const rows = Math.ceil(sets.length / GRID.columns);
    const width =
      GRID.sectionPad * 2 + columns * columnWidth + Math.max(0, columns - 1) * GRID.gapX;
    const height =
      GRID.sectionPad * 2 + rows * rowHeight + Math.max(0, rows - 1) * GRID.gapY;
    section.resizeWithoutConstraints(width, height);
    section.x = GRID.originX;
    section.y = y;
    y += height + GRID.sectionGap;
  }
}

function completeMessage(importedCount: number, skippedCount: number): string {
  if (importedCount === 0) {
    return 'Those icons are already on the page';
  }
  const added = importedCount === 1 ? 'Added 1 icon' : `Added ${importedCount} icons`;
  if (skippedCount === 0) {
    return added;
  }
  return skippedCount === 1
    ? `${added}. 1 was already there`
    : `${added}. ${skippedCount} were already there`;
}

function notifyProgress(label: string, current: number, totalCount: number): void {
  const now = Date.now();
  if (now - lastNotifyAt < 350 && current !== totalCount && current !== 0) {
    return;
  }
  lastNotifyAt = now;
  const suffix =
    totalCount > 1 ? ` · ${Math.min(current, totalCount)}/${totalCount}` : '';
  clearNotify();
  notifyHandle = figma.notify(`${label}${suffix}`, { timeout: Infinity });
}

function clearNotify(): void {
  notifyHandle?.cancel();
  notifyHandle = null;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function post(message: PluginToUiMessage): void {
  figma.ui.postMessage(message);
}
