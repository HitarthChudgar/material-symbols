import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const metadataUrl = 'https://fonts.google.com/metadata/icons?key=material_symbols&incomplete=true';
const codepointsUrl =
  'https://raw.githubusercontent.com/google/material-design-icons/master/variablefont/MaterialSymbolsRounded%5BFILL%2CGRAD%2Copsz%2Cwght%5D.codepoints';

const metadataResponse = await fetch(metadataUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
if (!metadataResponse.ok) {
  throw new Error(`Could not download icon metadata (${metadataResponse.status}).`);
}
const metadata = JSON.parse((await metadataResponse.text()).replace(/^\)\]\}'\s*/, ''));

const codepointsResponse = await fetch(codepointsUrl);
if (!codepointsResponse.ok) {
  throw new Error(`Could not download codepoints (${codepointsResponse.status}).`);
}

const icons = (await codepointsResponse.text())
  .trim()
  .split(/\n/)
  .map((line) => {
    const [name, hex] = line.trim().split(/\s+/);
    return { name, codePoint: Number.parseInt(hex, 16) };
  });

const CATEGORIES = [
  'Actions',
  'Activities',
  'Android',
  'Audio&Video',
  'Business',
  'Communicate',
  'Hardware',
  'Home',
  'Household',
  'Images',
  'Maps',
  'Privacy',
  'Social',
  'Text',
  'Transit',
  'Travel',
  'UI actions',
];
const CATEGORY_SET = new Set(CATEGORIES);
const LEGACY_CATEGORY_MAP = {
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
const NAME_FALLBACKS = [
  [/battery|wifi|hardware|device|glasses|watch/, 'Hardware'],
  [/photo|image|camera|astro|draw|filter|recognition|shapes/, 'Images'],
  [/map|location|place|pin|travel|flight/, 'Maps'],
  [/video|audio|voice|mic|volume|play|sound/, 'Audio&Video'],
  [/home|nest|sleep|room|thermostat|temp/, 'Home'],
  [/pay|business|performance|shop/, 'Business'],
  [/mail|chat|call|review|communicat/, 'Communicate'],
  [/text|font|width|edit|write|handwriting/, 'Text'],
  [/social|people|person|youtube|sign_language/, 'Social'],
  [/health|vital|activity|fitness/, 'Activities'],
];

const symbolCategories = new Map();
const legacyCategories = new Map();
for (const icon of metadata.icons) {
  const category = icon.categories?.[0];
  if (!category) continue;
  const unsupported = new Set(icon.unsupported_families ?? []);
  if (unsupported.has('Material Symbols Rounded')) {
    if (!legacyCategories.has(icon.name)) legacyCategories.set(icon.name, category);
    continue;
  }
  symbolCategories.set(icon.name, category);
}

const namesByCodePoint = new Map();
for (const icon of icons) {
  const names = namesByCodePoint.get(icon.codePoint) ?? [];
  names.push(icon.name);
  namesByCodePoint.set(icon.codePoint, names);
}

function fallbackCategory(name) {
  for (const [pattern, category] of NAME_FALLBACKS) {
    if (pattern.test(name)) return category;
  }
  return 'UI actions';
}

function resolve(icon) {
  const direct = symbolCategories.get(icon.name);
  if (direct && CATEGORY_SET.has(direct)) return direct;
  const siblings = namesByCodePoint.get(icon.codePoint) ?? [];
  for (const sibling of siblings) {
    const category = symbolCategories.get(sibling);
    if (category && CATEGORY_SET.has(category)) return category;
  }
  const legacy =
    legacyCategories.get(icon.name) ?? siblings.map((name) => legacyCategories.get(name)).find(Boolean);
  if (legacy && LEGACY_CATEGORY_MAP[legacy]) return LEGACY_CATEGORY_MAP[legacy];
  return fallbackCategory(icon.name);
}

const entries = icons
  .map((icon) => [icon.name, resolve(icon)])
  .sort((a, b) => a[0].localeCompare(b[0]));

const counts = Object.fromEntries(CATEGORIES.map((category) => [category, 0]));
for (const [, category] of entries) counts[category] += 1;

const body = entries.map(([name, category]) => `  ${JSON.stringify(name)}: ${JSON.stringify(category)},`).join('\n');
const output = `export const FALLBACK_CATEGORY_BY_ICON: Record<string, string> = {\n${body}\n};\n`;
fs.writeFileSync(path.join(root, 'src/category-data.ts'), output);
console.log(`Wrote ${entries.length} icon categories`);
console.log(counts);
