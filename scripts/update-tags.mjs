import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const siteTagsUrl =
  'https://fonts.google.com/_/GoogleFontsCatalogUi/data/batchexecute?rpcids=DKYLlb&source-path=%2Ficons&hl=en-US&rt=c';
const codepointsUrl =
  'https://raw.githubusercontent.com/google/material-design-icons/master/variablefont/MaterialSymbolsRounded%5BFILL%2CGRAD%2Copsz%2Cwght%5D.codepoints';

const body = new URLSearchParams();
body.set(
  'f.req',
  JSON.stringify([[['DKYLlb', JSON.stringify([null, null, 'Material Symbols Rounded']), null, 'generic']]]),
);

const tagsResponse = await fetch(siteTagsUrl, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
    'User-Agent': 'Mozilla/5.0',
  },
  body: `${body.toString()}&`,
});
if (!tagsResponse.ok) {
  throw new Error(`Could not download icon descriptions (${tagsResponse.status}).`);
}

const tagsByIcon = parseSiteTags(await tagsResponse.text());

const codepointsResponse = await fetch(codepointsUrl);
if (!codepointsResponse.ok) {
  throw new Error(`Could not download codepoints (${codepointsResponse.status}).`);
}

const icons = (await codepointsResponse.text())
  .trim()
  .split(/\n/)
  .map((line) => line.trim().split(/\s+/)[0]);

const entries = icons
  .map((name) => [name, formatIconDescription(tagsByIcon.get(name) ?? [])])
  .filter(([, description]) => description)
  .sort((a, b) => a[0].localeCompare(b[0]));

const fileBody = entries
  .map(([name, description]) => `  ${JSON.stringify(name)}: ${JSON.stringify(description)},`)
  .join('\n');
const output = `export const FALLBACK_TAGS_BY_ICON: Record<string, string> = {\n${fileBody}\n};\n`;
fs.writeFileSync(path.join(root, 'src/tag-data.ts'), output);
console.log(`Wrote ${entries.length} icon descriptions`);
console.log(entries.find(([name]) => name === 'home')?.[1] ?? 'home missing');

function formatIconDescription(tags) {
  if (tags.length === 0) return '';
  const joined = tags.join(', ');
  return joined.charAt(0).toLocaleUpperCase() + joined.slice(1);
}

function parseSiteTags(text) {
  const jsonLine = text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.startsWith('[['));
  if (!jsonLine) {
    throw new Error('Google icon descriptions were not in the expected format.');
  }
  const outer = JSON.parse(jsonLine);
  const payload = JSON.parse(outer[0][2]);
  const tagsByName = new Map();
  for (const group of payload[0]) {
    const tags = Array.isArray(group?.[0]) ? group[0] : [];
    const names = Array.isArray(group?.[1]) ? group[1] : [];
    if (tags.length === 0) continue;
    for (const name of names) {
      const existing = tagsByName.get(name) ?? [];
      existing.push(...tags);
      tagsByName.set(name, existing);
    }
  }
  return tagsByName;
}
