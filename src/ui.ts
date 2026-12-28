import { FALLBACK_CATEGORY_BY_ICON } from './category-data';
import { FALLBACK_TAGS_BY_ICON } from './tag-data';
import {
  CATEGORIES,
  CATEGORY_IDS,
  buildCategoryIndex,
  countByCategory,
  displayCategory,
  parseMetadata,
} from './categories';
import {
  CODEPOINTS_URL,
  DEFAULT_ICON_STYLE,
  FONT_URL,
  METADATA_URL,
  SITE_TAGS_FAMILY,
  SITE_TAGS_URL,
  isDefaultStyle,
  normalizeIconStyle,
  styleKey,
  type IconStyle,
} from './config';
import { createExtractor, parseCodepoints, type ExtractedIcon, type IconDefinition } from './extract';
import type { DescriptionUpdate, PluginToUiMessage, UiToPluginMessage } from './messages';
import { buildTagIndex, parseSiteTags } from './tags';
import { validateExtractedGeometry } from './validate';

const categoriesEl = document.getElementById('categories') as HTMLDivElement;
const resultsEl = document.getElementById('results') as HTMLDivElement;
const categoriesWrap = document.getElementById('categories-wrap') as HTMLDivElement;
const resultsWrap = document.getElementById('results-wrap') as HTMLDivElement;
const categoriesThumb = document.getElementById('categories-thumb') as HTMLDivElement;
const resultsThumb = document.getElementById('results-thumb') as HTMLDivElement;
const generateButton = document.getElementById('generate') as HTMLButtonElement;
const cancelButton = document.getElementById('cancel') as HTMLButtonElement;
const selectAllButton = document.getElementById('select-all') as HTMLButtonElement;
const searchSelectAllButton = document.getElementById('search-select-all') as HTMLButtonElement;
const categoryHead = document.getElementById('category-head') as HTMLDivElement;
const searchHead = document.getElementById('search-head') as HTMLDivElement;
const searchTitle = document.getElementById('search-title') as HTMLDivElement;
const searchInput = document.getElementById('search') as HTMLInputElement;
const searchWrap = document.getElementById('search-wrap') as HTMLDivElement;
const searchQueryClearButton = document.getElementById('search-query-clear') as HTMLButtonElement;
const modeCategoriesButton = document.getElementById('mode-categories') as HTMLButtonElement;
const modeSearchButton = document.getElementById('mode-search') as HTMLButtonElement;
const styleSizeSelect = document.getElementById('style-size') as HTMLSelectElement;
const styleWeightSelect = document.getElementById('style-weight') as HTMLSelectElement;
const styleGradeSelect = document.getElementById('style-grade') as HTMLSelectElement;
const styleResetButton = document.getElementById('style-reset') as HTMLButtonElement;

type UiState = 'idle' | 'generating';
type Mode = 'categories' | 'search';
type Extractor = ReturnType<typeof createExtractor>;

type SourceCache = {
  fontBuffer: ArrayBuffer | null;
  codepointsText: string | null;
  metadataText: string | null | undefined;
  siteTagsText: string | null | undefined;
  icons: IconDefinition[] | null;
  extractor: Extractor | null;
  extractorKey: string | null;
};

type PluginWaiter = {
  types: Array<PluginToUiMessage['type']>;
  resolve: (message: PluginToUiMessage) => void;
  reject: (error: Error) => void;
};

const SEARCH_LIMIT = 200;
const SEARCH_DEBOUNCE_MS = 100;
const BATCH_SIZE = 40;
const ICON_NAMES = Object.keys(FALLBACK_CATEGORY_BY_ICON).sort((a, b) => a.localeCompare(b));

let uiState: UiState = 'idle';
let mode: Mode = 'categories';
let busy = false;
let cancelled = false;
let lastProgressPost = 0;
let searchTimer = 0;
let selected = new Set(CATEGORY_IDS);
let selectedIcons = new Set<string>();
let searchQuery = '';
let currentStyle: IconStyle = { ...DEFAULT_ICON_STYLE };
let previewFontReady = false;
let previewFontPromise: Promise<void> | null = null;
let categoryIndex = new Map(Object.entries(FALLBACK_CATEGORY_BY_ICON));
let tagIndex = new Map(Object.entries(FALLBACK_TAGS_BY_ICON));
let counts = countByCategory(categoryIndex);
let pluginWaiters: PluginWaiter[] = [];
const sourceCache: SourceCache = {
  fontBuffer: null,
  codepointsText: null,
  metadataText: undefined,
  siteTagsText: undefined,
  icons: null,
  extractor: null,
  extractorKey: null,
};

bindOverlayScroll(categoriesEl, categoriesThumb);
bindOverlayScroll(resultsEl, resultsThumb);
renderMode();
syncStyleControls();
setUiState('idle');
post({ type: 'ready' });

modeCategoriesButton.onclick = () => setMode('categories');
modeSearchButton.onclick = () => setMode('search');

selectAllButton.onclick = () => {
  if (busy) return;
  selected = categoriesAllSelected() ? new Set() : new Set(CATEGORY_IDS);
  persistSelection();
  renderCategories();
  updateSummary();
};

searchSelectAllButton.onclick = () => {
  if (busy) return;
  flushSearchRender();
  if (searchResultsAllSelected()) {
    selectedIcons = new Set();
  } else {
    for (const name of currentSearchResults()) {
      selectedIcons.add(name);
    }
  }
  renderSearchResults();
  updateSummary();
};

searchInput.oninput = () => {
  searchQuery = searchInput.value;
  updateSearchClear();
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    renderSearchResults();
    updateSummary();
  }, SEARCH_DEBOUNCE_MS);
};

searchQueryClearButton.onclick = () => {
  if (busy) return;
  searchInput.value = '';
  searchQuery = '';
  updateSearchClear();
  window.clearTimeout(searchTimer);
  renderSearchResults();
  updateSummary();
  searchInput.focus();
};

styleSizeSelect.onchange = () => updateStyleFromControls();
styleWeightSelect.onchange = () => updateStyleFromControls();
styleGradeSelect.onchange = () => updateStyleFromControls();
styleResetButton.onclick = () => {
  if (busy) return;
  currentStyle = { ...DEFAULT_ICON_STYLE };
  syncStyleControls();
};

generateButton.onclick = () => {
  if (busy || selectedIconCount() === 0) {
    return;
  }
  void run();
};

cancelButton.onclick = () => {
  if (!busy) return;
  cancelled = true;
  cancelButton.disabled = true;
  rejectPluginWaiters(new Error('cancelled'));
  post({ type: 'cancel-generate' });
};

window.onmessage = (event: MessageEvent<{ pluginMessage?: PluginToUiMessage }>) => {
  const message = event.data.pluginMessage;
  if (!message) {
    return;
  }

  settlePluginWaiters(message);

  if (message.type === 'init') {
    if (message.selectedCategories && message.selectedCategories.length > 0) {
      selected = new Set(message.selectedCategories.filter((id) => CATEGORY_IDS.includes(id)));
    }
    if (message.mode === 'search' || message.mode === 'categories') {
      mode = message.mode;
    }
    renderMode();
    setUiState('idle');
    return;
  }

  if (message.type === 'progress' || message.type === 'batch-done') {
    const current = message.type === 'batch-done' ? message.processed : message.current;
    const total = message.total;
    const label = message.type === 'batch-done' ? 'Adding icons…' : message.label;
    setProgress(label, current, total);
  }

  if (message.type === 'complete') {
    finishRun('idle');
  }

  if (message.type === 'cancelled') {
    finishRun('idle');
  }

  if (message.type === 'error') {
    fail();
  }
};

async function run(): Promise<void> {
  busy = true;
  cancelled = false;
  setUiState('generating');
  setProgress(sourceCache.fontBuffer ? 'Getting icons ready…' : 'Downloading icons…', 0, 1);

  try {
    const ready = waitForPluginMessage(['generate-ready']);
    post({ type: 'prepare-generate', style: currentStyle });

    const sources = await loadSources();
    throwIfCancelled();
    setProgress('Getting icons ready…', 1, 1);

    const availableIcons = sources.icons;
    if (availableIcons.length === 0) {
      throw new Error("Couldn't load the icon list. Try again.");
    }

    applyLiveIndexes(availableIcons, sources.metadataText, sources.siteTagsText);

    const icons = availableIcons
      .filter((icon) => isSelectedForGeneration(icon.name))
      .sort((a, b) => a.name.localeCompare(b.name));

    if (icons.length === 0) {
      throw new Error(
        mode === 'search' ? 'Select at least one icon.' : 'Select at least one category.',
      );
    }

    const prepared = await ready;
    if (prepared.type !== 'generate-ready') {
      throw new Error("The icon page isn't ready. Try again.");
    }
    const existingNames = new Set(prepared.existingNames);
    throwIfCancelled();

    post({ type: 'generate-start', total: icons.length, style: currentStyle });
    await waitForPluginMessage(['progress']);
    throwIfCancelled();

    const missing = icons.filter((icon) => !existingNames.has(icon.name));
    const existing = icons.filter((icon) => existingNames.has(icon.name));

    for (let i = 0; i < existing.length; i += BATCH_SIZE) {
      throwIfCancelled();
      await sendImportBatch(existing.slice(i, i + BATCH_SIZE).map(descriptionUpdate));
    }

    if (missing.length > 0) {
      setProgress('Checking the icons…', 1, 1);
      const extractor = await getExtractor();
      const iconsByName = new Map(availableIcons.map((icon) => [icon.name, icon]));

      await validateExtractedGeometry((name) => {
        const icon = iconsByName.get(name);
        if (!icon) {
          throw new Error("Couldn't check the icons. Try again.");
        }
        const extracted = extractor.extract(
          icon,
          categoryIndex.get(name) ?? 'UI actions',
          iconDescription(name),
        );
        return {
          regularPath: extracted.regularPath,
          filledPath: extracted.filledPath,
        };
      }, currentStyle, (message) => setProgress(message, 1, 1));
      throwIfCancelled();

      for (let i = 0; i < missing.length; i += BATCH_SIZE) {
        throwIfCancelled();
        const batch = missing.slice(i, i + BATCH_SIZE).map((icon) => extractIcon(extractor, icon));
        setProgress('Drawing icons…', Math.min(i + batch.length, missing.length), missing.length);
        await sendImportBatch(batch);
        await yieldToUi();
      }
    }

    post({ type: 'import-complete' });
  } catch (error) {
    if (cancelled || (error instanceof Error && error.message === 'cancelled')) {
      post({ type: 'cancel-generate' });
      finishRun('idle');
      return;
    }
    const message = error instanceof Error ? error.message : "Couldn't add the icons. Try again.";
    post({ type: 'error', message });
    fail();
  }
}

async function loadSources(): Promise<{
  icons: IconDefinition[];
  metadataText: string | null;
  siteTagsText: string | null;
}> {
  const [codepointsText, metadataText, siteTagsText] = await Promise.all([
    sourceCache.codepointsText ?? downloadText(CODEPOINTS_URL),
    sourceCache.metadataText !== undefined ? sourceCache.metadataText : downloadMetadata(),
    sourceCache.siteTagsText !== undefined ? sourceCache.siteTagsText : downloadSiteTags(),
  ]);

  sourceCache.codepointsText = codepointsText;
  sourceCache.metadataText = metadataText;
  sourceCache.siteTagsText = siteTagsText;

  if (!sourceCache.icons) {
    sourceCache.icons = parseCodepoints(codepointsText);
  }

  return {
    icons: sourceCache.icons,
    metadataText,
    siteTagsText,
  };
}

async function getExtractor(): Promise<Extractor> {
  const key = styleKey(currentStyle);
  if (sourceCache.extractor && sourceCache.extractorKey === key) {
    return sourceCache.extractor;
  }
  if (!sourceCache.fontBuffer) {
    setProgress('Downloading icons…', 0, 1);
    sourceCache.fontBuffer = await downloadBuffer(FONT_URL);
  }
  sourceCache.extractor = createExtractor(sourceCache.fontBuffer, currentStyle);
  sourceCache.extractorKey = key;
  return sourceCache.extractor;
}

function updateStyleFromControls(): void {
  if (busy) {
    syncStyleControls();
    return;
  }
  currentStyle = normalizeIconStyle({
    size: Number(styleSizeSelect.value),
    weight: Number(styleWeightSelect.value),
    grade: Number(styleGradeSelect.value),
  });
  syncStyleControls();
}

function syncStyleControls(): void {
  styleSizeSelect.value = String(currentStyle.size);
  styleWeightSelect.value = String(currentStyle.weight);
  styleGradeSelect.value = String(currentStyle.grade);
  styleResetButton.disabled = busy || isDefaultStyle(currentStyle);
  updatePreviewStyle();
}

function updatePreviewStyle(): void {
  const root = document.documentElement;
  root.style.setProperty('--preview-wght', String(currentStyle.weight));
  root.style.setProperty('--preview-grad', String(currentStyle.grade));
  root.style.setProperty('--preview-opsz', String(currentStyle.size));
}

async function ensurePreviewFont(): Promise<void> {
  if (previewFontReady) {
    return;
  }
  if (!previewFontPromise) {
    previewFontPromise = loadPreviewFont();
  }
  await previewFontPromise;
}

async function loadPreviewFont(): Promise<void> {
  try {
    if (!sourceCache.fontBuffer) {
      const response = await fetch(FONT_URL);
      if (!response.ok) {
        throw new Error('font');
      }
      sourceCache.fontBuffer = await response.arrayBuffer();
    }
    const blob = new Blob([sourceCache.fontBuffer], { type: 'font/ttf' });
    const fontUrl = URL.createObjectURL(blob);
    const style = document.createElement('style');
    style.textContent = `@font-face{font-family:"Material Symbols Rounded";src:url(${fontUrl});font-weight:100 700;font-style:normal;}`;
    document.head.appendChild(style);
    await document.fonts.load('24px "Material Symbols Rounded"');
    previewFontReady = true;
    document.documentElement.classList.add('preview-font-ready');
  } catch {
    previewFontPromise = null;
  }
}

function applyLiveIndexes(
  availableIcons: IconDefinition[],
  metadataText: string | null,
  siteTagsText: string | null,
): void {
  let listsChanged = false;

  if (metadataText) {
    const metadata = parseMetadata(metadataText);
    categoryIndex = buildCategoryIndex(availableIcons, metadata);
    counts = countByCategory(categoryIndex);
    listsChanged = true;
  }

  if (siteTagsText) {
    tagIndex = buildTagIndex(availableIcons, parseSiteTags(siteTagsText));
  }

  if (listsChanged) {
    renderCategories();
    renderSearchResults();
    updateSummary();
  }
}

async function sendImportBatch(icons: Array<ExtractedIcon | DescriptionUpdate>): Promise<void> {
  if (icons.length === 0) {
    return;
  }
  const done = waitForPluginMessage(['batch-done']);
  post({ type: 'import-batch', icons });
  await done;
}

function descriptionUpdate(icon: IconDefinition): DescriptionUpdate {
  return {
    name: icon.name,
    description: iconDescription(icon.name),
  };
}

function extractIcon(extractor: Extractor, icon: IconDefinition): ExtractedIcon {
  return extractor.extract(
    icon,
    categoryIndex.get(icon.name) ?? 'UI actions',
    iconDescription(icon.name),
  );
}

function iconDescription(name: string): string {
  return tagIndex.get(name) ?? '';
}

function setMode(next: Mode): void {
  if (busy || mode === next) {
    return;
  }
  mode = next;
  persistSelection();
  renderMode();
  updateSummary();
  if (mode === 'search') {
    searchInput.focus();
    void ensurePreviewFont();
  }
}

function renderMode(): void {
  const searchMode = mode === 'search';
  modeCategoriesButton.setAttribute('aria-selected', searchMode ? 'false' : 'true');
  modeSearchButton.setAttribute('aria-selected', searchMode ? 'true' : 'false');
  categoryHead.hidden = searchMode;
  categoriesWrap.hidden = searchMode;
  searchWrap.hidden = !searchMode;
  searchHead.hidden = !searchMode;
  resultsWrap.hidden = !searchMode;
  updateSearchClear();
  renderCategories();
  renderSearchResults();
  if (searchMode) {
    void ensurePreviewFont();
  }
}

function renderCategories(): void {
  const scrollTop = categoriesEl.scrollTop;
  categoriesEl.replaceChildren();
  for (const category of CATEGORIES) {
    categoriesEl.appendChild(
      createCheckRow({
        name: displayCategory(category.id),
        count: String(counts[category.id] ?? 0),
        checked: selected.has(category.id),
        onChange: (checked) => {
          if (checked) {
            selected.add(category.id);
          } else {
            selected.delete(category.id);
          }
          persistSelection();
          updateSummary();
        },
      }),
    );
  }
  categoriesEl.scrollTop = scrollTop;
  updateOverlayScroll(categoriesEl, categoriesThumb);
}

function renderSearchResults(): void {
  const scrollTop = resultsEl.scrollTop;
  resultsEl.replaceChildren();
  const nameList = parseIconNameList(searchQuery);
  if (nameList) {
    renderNameListResults(nameList, scrollTop);
    return;
  }

  const query = normalizeQuery(searchQuery);
  if (!query) {
    const selectedNames = [...selectedIcons].sort((a, b) => a.localeCompare(b));
    if (selectedNames.length === 0) {
      searchTitle.textContent = 'Results';
      resultsEl.appendChild(emptyState('Find an icon', 'Try home, search'));
      updateOverlayScroll(resultsEl, resultsThumb);
      return;
    }
    searchTitle.textContent =
      selectedNames.length === 1 ? '1 selected' : `${selectedNames.length} selected`;
    appendSearchCards(selectedNames);
    resultsEl.scrollTop = scrollTop;
    updateOverlayScroll(resultsEl, resultsThumb);
    return;
  }

  const ranked = rankedSearchResults();
  const matches = ranked.slice(0, SEARCH_LIMIT);
  const truncated = ranked.length > SEARCH_LIMIT;
  searchTitle.textContent =
    ranked.length === 0 ? 'No results' : truncated ? `${SEARCH_LIMIT}+ results` : `${ranked.length} results`;
  if (matches.length === 0) {
    resultsEl.appendChild(emptyState('No icons found', 'Try another name'));
    updateOverlayScroll(resultsEl, resultsThumb);
    return;
  }

  appendSearchCards(matches);
  resultsEl.scrollTop = scrollTop;
  updateOverlayScroll(resultsEl, resultsThumb);
}

function renderNameListResults(
  nameList: { matched: string[]; unmatched: string[] },
  scrollTop: number,
): void {
  if (nameList.matched.length === 0) {
    searchTitle.textContent = nameList.unmatched.length > 0 ? 'No matches' : 'Results';
    resultsEl.appendChild(
      emptyState(
        'No icons found',
        nameList.unmatched.length > 0 ? `No icon named ${nameList.unmatched[0]}` : 'Try home, search',
      ),
    );
    updateOverlayScroll(resultsEl, resultsThumb);
    return;
  }

  const resultLabel = nameList.matched.length === 1 ? '1 result' : `${nameList.matched.length} results`;
  searchTitle.textContent =
    nameList.unmatched.length === 0
      ? resultLabel
      : `${resultLabel} · ${nameList.unmatched.length} not found`;
  appendSearchCards(nameList.matched);
  resultsEl.scrollTop = scrollTop;
  updateOverlayScroll(resultsEl, resultsThumb);
}

function appendSearchCards(names: string[]): void {
  const showingSelected = normalizeQuery(searchQuery).length === 0;
  const showingNameList = parseIconNameList(searchQuery) !== null;
  for (const name of names) {
    resultsEl.appendChild(
      createSearchCard({
        name,
        checked: selectedIcons.has(name),
        onChange: (checked) => {
          if (checked) {
            selectedIcons.add(name);
          } else {
            selectedIcons.delete(name);
          }
          updateSummary();
          if (showingSelected || showingNameList) {
            renderSearchResults();
          }
        },
      }),
    );
  }
}

function createSearchCard(options: {
  name: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}): HTMLLabelElement {
  const card = document.createElement('label');
  card.className = 'card';
  card.title = options.name;
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = options.checked;
  input.disabled = busy;
  input.onchange = () => {
    if (busy) return;
    options.onChange(input.checked);
  };
  card.innerHTML = [
    '',
    '<span class="check" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="m5 12 5 5L20 7" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></span>',
    `<span class="icon-preview" aria-hidden="true">${escapeHtml(options.name)}</span>`,
    `<span class="card-name">${escapeHtml(options.name)}</span>`,
  ].join('');
  card.prepend(input);
  return card;
}

function createCheckRow(options: {
  name: string;
  count: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}): HTMLLabelElement {
  const row = document.createElement('label');
  row.className = 'row';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = options.checked;
  input.disabled = busy;
  input.onchange = () => {
    if (busy) return;
    options.onChange(input.checked);
  };
  row.innerHTML = [
    '',
    '<span class="check" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="m5 12 5 5L20 7" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></span>',
    `<span class="row-name">${escapeHtml(options.name)}</span>`,
    `<span class="count">${escapeHtml(options.count)}</span>`,
  ].join('');
  row.prepend(input);
  return row;
}

function emptyState(title: string, hint: string): HTMLDivElement {
  const empty = document.createElement('div');
  empty.className = 'empty';
  empty.innerHTML = [
    '<span class="empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="6" stroke="currentColor" stroke-width="2"/><path d="m16 16 4 4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></span>',
    `<strong>${escapeHtml(title)}</strong>`,
    `<p>${escapeHtml(hint)}</p>`,
  ].join('');
  return empty;
}

function flushSearchRender(): void {
  window.clearTimeout(searchTimer);
  renderSearchResults();
}

function currentSearchResults(): string[] {
  const nameList = parseIconNameList(searchQuery);
  if (nameList) {
    return nameList.matched;
  }
  if (!normalizeQuery(searchQuery)) {
    return [...selectedIcons].sort((a, b) => a.localeCompare(b));
  }
  return rankedSearchResults().slice(0, SEARCH_LIMIT);
}

function categoriesAllSelected(): boolean {
  return selected.size === CATEGORY_IDS.length;
}

function searchResultsAllSelected(): boolean {
  const names = currentSearchResults();
  return names.length > 0 && names.every((name) => selectedIcons.has(name));
}

function updateSelectToggles(): void {
  const categoriesClear = categoriesAllSelected();
  selectAllButton.textContent = categoriesClear ? 'Clear' : 'Select all';
  selectAllButton.setAttribute('aria-pressed', categoriesClear ? 'true' : 'false');

  const searchClear = searchResultsAllSelected();
  searchSelectAllButton.textContent = searchClear ? 'Clear' : 'Select all';
  searchSelectAllButton.setAttribute('aria-pressed', searchClear ? 'true' : 'false');
  if (!busy) {
    searchSelectAllButton.disabled = currentSearchResults().length === 0;
  }
}

function parseIconNameList(value: string): { matched: string[]; unmatched: string[] } | null {
  if (!/[,]|\n/.test(value)) {
    return null;
  }

  const tokens = value.split(/[,\n]+/);
  const endsWithSeparator = /[,\n]\s*$/.test(value);
  const matched: string[] = [];
  const unmatched: string[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]?.trim() ?? '';
    if (!token) {
      continue;
    }
    const resolved = resolveIconName(token);
    const isLast = i === tokens.length - 1;
    if (!resolved && isLast && !endsWithSeparator && isIconPrefix(token)) {
      continue;
    }
    if (!resolved) {
      if (!seen.has(token.toLowerCase())) {
        unmatched.push(token);
        seen.add(token.toLowerCase());
      }
      continue;
    }
    if (!seen.has(resolved)) {
      matched.push(resolved);
      seen.add(resolved);
    }
  }

  return { matched, unmatched };
}

function resolveIconName(token: string): string | null {
  const normalized = iconToken(token);
  return categoryIndex.has(normalized) ? normalized : null;
}

function isIconPrefix(token: string): boolean {
  const normalized = iconToken(token);
  if (!normalized) {
    return false;
  }
  for (const name of categoryIndex.keys()) {
    if (name.startsWith(normalized)) {
      return true;
    }
  }
  return false;
}

function iconToken(token: string): string {
  return token.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

function rankedSearchResults(): string[] {
  const query = normalizeQuery(searchQuery);
  if (!query) {
    return [];
  }

  const matches: Array<{ name: string; rank: number }> = [];
  for (const name of ICON_NAMES) {
    const rank = searchRank(name, query);
    if (rank !== null) {
      matches.push({ name, rank });
    }
  }

  matches.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  return matches.map((match) => match.name);
}

function searchRank(name: string, query: string): number | null {
  const normalizedName = normalizeQuery(name);
  const category = normalizeQuery(displayCategory(categoryIndex.get(name) ?? ''));

  if (normalizedName === query) {
    return 0;
  }
  if (normalizedName.startsWith(query)) {
    return 1;
  }
  if (normalizedName.split(' ').some((part) => part.startsWith(query))) {
    return 2;
  }
  if (normalizedName.includes(query)) {
    return 3;
  }
  if (category.includes(query)) {
    return 4;
  }
  return null;
}

function updateSearchClear(): void {
  searchQueryClearButton.hidden = searchInput.value.length === 0;
}

function normalizeQuery(value: string): string {
  return value.trim().toLowerCase().replace(/[_-]+/g, ' ');
}

function isSelectedForGeneration(name: string): boolean {
  if (mode === 'search') {
    return selectedIcons.has(name);
  }
  return selected.has(categoryIndex.get(name) ?? 'UI actions');
}

function generateLabel(count: number): string {
  if (count <= 0) {
    return 'Generate';
  }
  if (count === 1) {
    return 'Generate 1 icon';
  }
  return `Generate ${count} icons`;
}

function updateSummary(): void {
  const icons = selectedIconCount();
  if (!busy) {
    generateButton.disabled = icons === 0;
    generateButton.textContent = generateLabel(icons);
  }
  updateSelectToggles();
}

function selectedIconCount(): number {
  if (mode === 'search') {
    return selectedIcons.size;
  }
  let total = 0;
  for (const category of selected) {
    total += counts[category] ?? 0;
  }
  return total;
}

function persistSelection(): void {
  post({ type: 'settings', categories: [...selected], mode });
}

function waitForPluginMessage(types: Array<PluginToUiMessage['type']>): Promise<PluginToUiMessage> {
  return new Promise((resolve, reject) => {
    pluginWaiters.push({ types, resolve, reject });
  });
}

function settlePluginWaiters(message: PluginToUiMessage): void {
  if (pluginWaiters.length === 0) {
    return;
  }

  const remaining: PluginWaiter[] = [];
  for (const waiter of pluginWaiters) {
    if (cancelled || message.type === 'cancelled') {
      waiter.reject(new Error('cancelled'));
      continue;
    }
    if (message.type === 'error') {
      waiter.reject(new Error(message.message));
      continue;
    }
    if (waiter.types.includes(message.type)) {
      waiter.resolve(message);
      continue;
    }
    remaining.push(waiter);
  }
  pluginWaiters = remaining;
}

function rejectPluginWaiters(error: Error): void {
  const waiters = pluginWaiters;
  pluginWaiters = [];
  for (const waiter of waiters) {
    waiter.reject(error);
  }
}

async function downloadBuffer(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("Couldn't download the icons. Check your connection and try again.");
  }

  const total = Number(response.headers.get('content-length') || 0);
  if (!response.body || total <= 0) {
    setProgress('Downloading icons…', 0, 1);
    return response.arrayBuffer();
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  while (true) {
    throwIfCancelled();
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    chunks.push(value);
    received += value.byteLength;
    setProgress('Downloading icons…', received, total);
  }

  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

async function downloadText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("Couldn't download the icons. Check your connection and try again.");
  }
  return response.text();
}

async function downloadMetadata(): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(METADATA_URL, { signal: controller.signal });
    if (!response.ok) {
      return null;
    }
    return await response.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function downloadSiteTags(): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const body = new URLSearchParams();
    body.set(
      'f.req',
      JSON.stringify([[['DKYLlb', JSON.stringify([null, null, SITE_TAGS_FAMILY]), null, 'generic']]]),
    );
    const response = await fetch(SITE_TAGS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: `${body.toString()}&`,
      signal: controller.signal,
    });
    if (!response.ok) {
      return null;
    }
    return await response.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function setUiState(state: UiState): void {
  uiState = state;
  busy = state === 'generating';
  const generating = state === 'generating';
  selectAllButton.disabled = generating;
  searchSelectAllButton.disabled = generating;
  modeCategoriesButton.disabled = generating;
  modeSearchButton.disabled = generating;
  searchInput.disabled = generating;
  searchQueryClearButton.disabled = generating;
  styleSizeSelect.disabled = generating;
  styleWeightSelect.disabled = generating;
  styleGradeSelect.disabled = generating;
  styleResetButton.disabled = generating || isDefaultStyle(currentStyle);
  cancelButton.hidden = !generating;
  cancelButton.disabled = false;
  generateButton.disabled = generating || selectedIconCount() === 0;
  generateButton.innerHTML = generating
    ? '<span class="spinner" aria-hidden="true"></span>Generating…'
    : generateLabel(selectedIconCount());
  setListsDisabled(generating);
  updateSummary();
}

function setListsDisabled(disabled: boolean): void {
  const inputs = document.querySelectorAll<HTMLInputElement>('.row input, .card input');
  for (let i = 0; i < inputs.length; i += 1) {
    inputs[i].disabled = disabled;
  }
}

function setProgress(label: string, current: number, total: number): void {
  if (uiState !== 'generating') {
    return;
  }
  const now = Date.now();
  if (now - lastProgressPost >= 200 || current === 0 || current === total) {
    lastProgressPost = now;
    const showCounts = !label.startsWith('Downloading');
    post({
      type: 'ui-progress',
      label,
      current: showCounts ? current : 0,
      total: showCounts ? total : 1,
    });
  }
}

function finishRun(state: UiState): void {
  cancelled = false;
  rejectPluginWaiters(new Error('cancelled'));
  setUiState(state);
}

function fail(): void {
  finishRun('idle');
}

function throwIfCancelled(): void {
  if (cancelled) {
    throw new Error('cancelled');
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function bindOverlayScroll(list: HTMLElement, thumb: HTMLElement): void {
  const update = () => updateOverlayScroll(list, thumb);
  list.addEventListener('scroll', update, { passive: true });
  new ResizeObserver(update).observe(list);
}

function updateOverlayScroll(list: HTMLElement, thumb: HTMLElement): void {
  const overflow = list.scrollHeight - list.clientHeight;
  if (overflow <= 1) {
    thumb.hidden = true;
    return;
  }

  thumb.hidden = false;
  const track = Math.max(list.clientHeight - 12, 0);
  const thumbHeight = Math.max(24, Math.round((list.clientHeight / list.scrollHeight) * track));
  const maxTop = Math.max(track - thumbHeight, 0);
  const top = (list.scrollTop / overflow) * maxTop;
  thumb.style.height = `${thumbHeight}px`;
  thumb.style.transform = `translateY(${top}px)`;
}

function post(message: UiToPluginMessage): void {
  parent.postMessage({ pluginMessage: message }, '*');
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}
