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
import { CODEPOINTS_URL, FONT_URL, METADATA_URL, SITE_TAGS_FAMILY, SITE_TAGS_URL } from './config';
import { createExtractor, parseCodepoints, type ExtractedIcon, type IconDefinition } from './extract';
import type { PluginToUiMessage, UiToPluginMessage } from './messages';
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
const selectNoneButton = document.getElementById('select-none') as HTMLButtonElement;
const searchSelectAllButton = document.getElementById('search-select-all') as HTMLButtonElement;
const searchClearButton = document.getElementById('search-clear') as HTMLButtonElement;
const categoryHead = document.getElementById('category-head') as HTMLDivElement;
const searchHead = document.getElementById('search-head') as HTMLDivElement;
const searchTitle = document.getElementById('search-title') as HTMLDivElement;
const searchInput = document.getElementById('search') as HTMLInputElement;
const searchWrap = document.getElementById('search-wrap') as HTMLDivElement;
const searchQueryClearButton = document.getElementById('search-query-clear') as HTMLButtonElement;
const modeCategoriesButton = document.getElementById('mode-categories') as HTMLButtonElement;
const modeSearchButton = document.getElementById('mode-search') as HTMLButtonElement;
const progressEl = document.getElementById('progress') as HTMLDivElement;
const progressBar = document.getElementById('progress-bar') as HTMLDivElement;
const statusEl = document.getElementById('status') as HTMLDivElement;

type UiState = 'idle' | 'generating';
type Mode = 'categories' | 'search';

const SEARCH_LIMIT = 200;
const ICON_NAMES = Object.keys(FALLBACK_CATEGORY_BY_ICON).sort((a, b) => a.localeCompare(b));

let uiState: UiState = 'idle';
let mode: Mode = 'categories';
let busy = false;
let cancelled = false;
let lastProgressPost = 0;
let selected = new Set(CATEGORY_IDS);
let selectedIcons = new Set<string>();
let searchQuery = '';
let categoryIndex = new Map(Object.entries(FALLBACK_CATEGORY_BY_ICON));
let tagIndex = new Map(Object.entries(FALLBACK_TAGS_BY_ICON));
let counts = countByCategory(categoryIndex);

bindOverlayScroll(categoriesEl, categoriesThumb);
bindOverlayScroll(resultsEl, resultsThumb);
renderMode();
setUiState('idle');
post({ type: 'ready' });

modeCategoriesButton.onclick = () => setMode('categories');
modeSearchButton.onclick = () => setMode('search');

selectAllButton.onclick = () => {
  if (busy) return;
  selected = new Set(CATEGORY_IDS);
  persistSelection();
  renderCategories();
  updateSummary();
};

selectNoneButton.onclick = () => {
  if (busy) return;
  selected = new Set();
  persistSelection();
  renderCategories();
  updateSummary();
};

searchSelectAllButton.onclick = () => {
  if (busy) return;
  for (const name of currentSearchResults()) {
    selectedIcons.add(name);
  }
  renderSearchResults();
  updateSummary();
};

searchClearButton.onclick = () => {
  if (busy) return;
  selectedIcons = new Set();
  renderSearchResults();
  updateSummary();
};

searchInput.oninput = () => {
  searchQuery = searchInput.value;
  updateSearchClear();
  renderSearchResults();
};

searchQueryClearButton.onclick = () => {
  if (busy) return;
  searchInput.value = '';
  searchQuery = '';
  updateSearchClear();
  renderSearchResults();
  searchInput.focus();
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
  setStatus('Stopping…');
  post({ type: 'cancel-generate' });
};

window.onmessage = (event: MessageEvent<{ pluginMessage?: PluginToUiMessage }>) => {
  const message = event.data.pluginMessage;
  if (!message) {
    return;
  }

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
    setStatus('Stopped');
  }

  if (message.type === 'error') {
    fail(message.message);
  }
};

async function run(): Promise<void> {
  busy = true;
  cancelled = false;
  setUiState('generating');
  setProgress('Downloading icons…', 0, 1);

  try {
    const [fontBuffer, codepointsText, metadataText, siteTagsText] = await Promise.all([
      downloadBuffer(FONT_URL),
      downloadText(CODEPOINTS_URL),
      downloadMetadata(),
      downloadSiteTags(),
    ]);
    throwIfCancelled();
    setProgress('Getting icons ready…', 1, 1);

    const availableIcons = parseCodepoints(codepointsText);
    if (availableIcons.length === 0) {
      throw new Error("Couldn't load the icon list. Try again.");
    }

    if (metadataText) {
      const metadata = parseMetadata(metadataText);
      categoryIndex = buildCategoryIndex(availableIcons, metadata);
      counts = countByCategory(categoryIndex);
      renderCategories();
      renderSearchResults();
      updateSummary();
    }

    if (siteTagsText) {
      tagIndex = buildTagIndex(availableIcons, parseSiteTags(siteTagsText));
    }

    const icons = availableIcons
      .filter((icon) => isSelectedForGeneration(icon.name))
      .sort((a, b) => a.name.localeCompare(b.name));

    if (icons.length === 0) {
      throw new Error(
        mode === 'search' ? 'Select at least one icon.' : 'Select at least one category.',
      );
    }

    const catalog: Record<string, string> = {};
    for (const icon of availableIcons) {
      catalog[icon.name] = categoryIndex.get(icon.name) ?? 'UI actions';
    }

    post({ type: 'generate-start', total: icons.length, catalog });
    await waitForPluginSignal('progress');
    throwIfCancelled();

    setProgress('Checking the icons…', 1, 1);
    const extractor = createExtractor(fontBuffer);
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
    }, (message) => setProgress(message, 1, 1));
    throwIfCancelled();

    const extractedIcons: ExtractedIcon[] = [];
    for (let i = 0; i < icons.length; i += 1) {
      throwIfCancelled();
      extractedIcons.push(extractIcon(extractor, icons[i]));
      if (i % 40 === 0 || i === icons.length - 1) {
        setProgress('Drawing icons…', i + 1, icons.length);
        await yieldToUi();
      }
    }

    const batchSize = 40;
    for (let i = 0; i < extractedIcons.length; i += batchSize) {
      throwIfCancelled();
      const batch = extractedIcons.slice(i, i + batchSize);
      const done = waitForPluginSignal('batch-done');
      post({ type: 'import-batch', icons: batch });
      await done;
    }

    post({ type: 'import-complete' });
  } catch (error) {
    if (cancelled || (error instanceof Error && error.message === 'cancelled')) {
      post({ type: 'cancel-generate' });
      finishRun('idle');
      setStatus('Stopped');
      return;
    }
    const message = error instanceof Error ? error.message : "Couldn't add the icons. Try again.";
    post({ type: 'error', message });
    fail(message);
  }
}

function extractIcon(
  extractor: ReturnType<typeof createExtractor>,
  icon: IconDefinition,
): ExtractedIcon {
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
  const query = normalizeQuery(searchQuery);
  if (!query) {
    searchTitle.textContent = 'Results';
    resultsEl.appendChild(emptyState('Find an icon', 'Try home'));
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

  for (const name of matches) {
    resultsEl.appendChild(
      createCheckRow({
        name,
        count: displayCategory(categoryIndex.get(name) ?? 'UI actions'),
        checked: selectedIcons.has(name),
        onChange: (checked) => {
          if (checked) {
            selectedIcons.add(name);
          } else {
            selectedIcons.delete(name);
          }
          updateSummary();
        },
      }),
    );
  }
  resultsEl.scrollTop = scrollTop;
  updateOverlayScroll(resultsEl, resultsThumb);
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

function currentSearchResults(): string[] {
  return rankedSearchResults().slice(0, SEARCH_LIMIT);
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

function waitForPluginSignal(type: PluginToUiMessage['type']): Promise<void> {
  return new Promise((resolve, reject) => {
    const handler = (event: MessageEvent<{ pluginMessage?: PluginToUiMessage }>) => {
      const message = event.data.pluginMessage;
      if (!message) {
        return;
      }
      if (cancelled || message.type === 'cancelled') {
        window.removeEventListener('message', handler);
        reject(new Error('cancelled'));
        return;
      }
      if (message.type === type) {
        window.removeEventListener('message', handler);
        resolve();
      }
      if (message.type === 'error') {
        window.removeEventListener('message', handler);
        reject(new Error(message.message));
      }
    };
    window.addEventListener('message', handler);
  });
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
  selectNoneButton.disabled = generating;
  searchSelectAllButton.disabled = generating;
  searchClearButton.disabled = generating;
  modeCategoriesButton.disabled = generating;
  modeSearchButton.disabled = generating;
  searchInput.disabled = generating;
  searchQueryClearButton.disabled = generating;
  cancelButton.hidden = !generating;
  cancelButton.disabled = false;
  progressEl.hidden = !generating;
  generateButton.disabled = generating || selectedIconCount() === 0;
  generateButton.innerHTML = generating
    ? '<span class="spinner" aria-hidden="true"></span>Generating…'
    : generateLabel(selectedIconCount());
  if (state !== 'generating') {
    progressBar.style.width = '0';
  }
  renderMode();
  updateSummary();
  if (state === 'idle') {
    clearStatus();
  }
}

function setProgress(label: string, current: number, total: number): void {
  if (uiState !== 'generating') {
    return;
  }
  progressEl.hidden = false;
  const ratio = total > 0 ? Math.min(1, current / total) : 0;
  progressBar.style.width = `${Math.round(ratio * 100)}%`;
  setStatus(label);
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

function setStatus(message: string, tone: '' | 'ok' | 'err' = ''): void {
  statusEl.hidden = message.length === 0;
  statusEl.className = tone ? `status ${tone}` : 'status';
  statusEl.textContent = message;
}

function clearStatus(): void {
  setStatus('');
}

function finishRun(state: UiState): void {
  cancelled = false;
  setUiState(state);
}

function fail(message: string): void {
  finishRun('idle');
  setStatus(message, 'err');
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
