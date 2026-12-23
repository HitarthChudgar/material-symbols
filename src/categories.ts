import type { IconDefinition } from './messages';

export type CategoryDefinition = {
  id: string;
  label: string;
};

export const CATEGORIES: CategoryDefinition[] = [
  { id: 'Actions', label: 'Actions' },
  { id: 'Activities', label: 'Activities' },
  { id: 'Android', label: 'Android' },
  { id: 'Audio&Video', label: 'Audio & Video' },
  { id: 'Business', label: 'Business' },
  { id: 'Communicate', label: 'Communicate' },
  { id: 'Hardware', label: 'Hardware' },
  { id: 'Home', label: 'Home' },
  { id: 'Household', label: 'Household' },
  { id: 'Images', label: 'Images' },
  { id: 'Maps', label: 'Maps' },
  { id: 'Privacy', label: 'Privacy' },
  { id: 'Social', label: 'Social' },
  { id: 'Text', label: 'Text' },
  { id: 'Transit', label: 'Transit' },
  { id: 'Travel', label: 'Travel' },
  { id: 'UI actions', label: 'UI actions' },
];

export const CATEGORY_IDS = CATEGORIES.map((category) => category.id);

const CATEGORY_LABELS = new Map(CATEGORIES.map((category) => [category.id, category.label]));

const LEGACY_CATEGORY_MAP: Record<string, string> = {
  action: 'Actions',
  alert: 'UI actions',
  av: 'Audio&Video',
  communication: 'Communicate',
  content: 'UI actions',
  device: 'Hardware',
  editor: 'Text',
  file: 'Business',
  hardware: 'Hardware',
  home: 'Home',
  image: 'Images',
  maps: 'Maps',
  navigation: 'UI actions',
  notification: 'UI actions',
  places: 'Maps',
  search: 'UI actions',
  social: 'Social',
  toggle: 'UI actions',
};

const NAME_FALLBACKS: Array<{ pattern: RegExp; category: string }> = [
  { pattern: /battery|wifi|hardware|device|glasses|watch/, category: 'Hardware' },
  { pattern: /photo|image|camera|astro|draw|filter|recognition|shapes/, category: 'Images' },
  { pattern: /map|location|place|pin|travel|flight/, category: 'Maps' },
  { pattern: /video|audio|voice|mic|volume|play|sound/, category: 'Audio&Video' },
  { pattern: /home|nest|sleep|room|thermostat|temp/, category: 'Home' },
  { pattern: /pay|business|performance|shop/, category: 'Business' },
  { pattern: /mail|chat|call|review|communicat/, category: 'Communicate' },
  { pattern: /text|font|width|edit|write|handwriting/, category: 'Text' },
  { pattern: /social|people|person|youtube|sign_language/, category: 'Social' },
  { pattern: /health|vital|activity|fitness/, category: 'Activities' },
];

type MetadataIcon = {
  name: string;
  categories?: string[];
  tags?: string[];
  unsupported_families?: string[];
};

type MetadataFile = {
  icons: MetadataIcon[];
};

export function displayCategory(id: string): string {
  return CATEGORY_LABELS.get(id) ?? id;
}

export function parseMetadata(text: string): MetadataFile {
  const jsonText = text.replace(/^\)\]\}'\s*/, '');
  let parsed: MetadataFile;
  try {
    parsed = JSON.parse(jsonText) as MetadataFile;
  } catch {
    throw new Error("Couldn't read Google's icon categories. Try again.");
  }
  if (!parsed || !Array.isArray(parsed.icons)) {
    throw new Error("Couldn't read Google's icon categories. Try again.");
  }
  return parsed;
}

export function buildCategoryIndex(
  icons: IconDefinition[],
  metadata: MetadataFile,
): Map<string, string> {
  const symbolCategories = new Map<string, string>();
  const legacyCategories = new Map<string, string>();

  for (const icon of metadata.icons) {
    const category = icon.categories?.[0];
    if (!category) {
      continue;
    }
    const unsupported = new Set(icon.unsupported_families ?? []);
    if (unsupported.has('Material Symbols Rounded')) {
      if (!legacyCategories.has(icon.name)) {
        legacyCategories.set(icon.name, category);
      }
      continue;
    }
    symbolCategories.set(icon.name, category);
  }

  const namesByCodePoint = new Map<number, string[]>();
  for (const icon of icons) {
    const names = namesByCodePoint.get(icon.codePoint) ?? [];
    names.push(icon.name);
    namesByCodePoint.set(icon.codePoint, names);
  }

  const resolved = new Map<string, string>();
  for (const icon of icons) {
    resolved.set(icon.name, resolveCategory(icon, namesByCodePoint, symbolCategories, legacyCategories));
  }
  return resolved;
}

export function countByCategory(index: Map<string, string>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const category of CATEGORY_IDS) {
    counts[category] = 0;
  }
  for (const category of index.values()) {
    counts[category] = (counts[category] ?? 0) + 1;
  }
  return counts;
}

function resolveCategory(
  icon: IconDefinition,
  namesByCodePoint: Map<number, string[]>,
  symbolCategories: Map<string, string>,
  legacyCategories: Map<string, string>,
): string {
  const direct = symbolCategories.get(icon.name);
  if (direct && CATEGORY_LABELS.has(direct)) {
    return direct;
  }

  const siblings = namesByCodePoint.get(icon.codePoint) ?? [];
  for (const sibling of siblings) {
    const category = symbolCategories.get(sibling);
    if (category && CATEGORY_LABELS.has(category)) {
      return category;
    }
  }

  const legacy =
    legacyCategories.get(icon.name) ??
    siblings.map((name) => legacyCategories.get(name)).find((value) => Boolean(value));
  if (legacy && LEGACY_CATEGORY_MAP[legacy]) {
    return LEGACY_CATEGORY_MAP[legacy];
  }

  return fallbackCategory(icon.name);
}

function fallbackCategory(name: string): string {
  for (const rule of NAME_FALLBACKS) {
    if (rule.pattern.test(name)) {
      return rule.category;
    }
  }
  return 'UI actions';
}
