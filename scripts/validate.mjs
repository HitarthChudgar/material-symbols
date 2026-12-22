import fs from 'node:fs';
import * as fontkit from 'fontkit';
import sharp from 'sharp';

const FONT_URL =
  'https://raw.githubusercontent.com/google/material-design-icons/master/variablefont/MaterialSymbolsRounded%5BFILL%2CGRAD%2Copsz%2Cwght%5D.ttf';
const CODEPOINTS_URL =
  'https://raw.githubusercontent.com/google/material-design-icons/master/variablefont/MaterialSymbolsRounded%5BFILL%2CGRAD%2Copsz%2Cwght%5D.codepoints';
const SVG_BASE_URL =
  'https://raw.githubusercontent.com/google/material-design-icons/master/symbols/web';
const VALIDATION_ICONS = [
  'home',
  'search',
  'settings',
  'favorite',
  'star',
  'check',
  'menu',
  'close',
  'arrow_back',
  '10k',
];

function tokenizePath(pathData) {
  const tokens = pathData.match(/[MLQCZmlqcz]|-?\d*\.?\d+(?:e[-+]?\d+)?/g);
  if (!tokens) {
    throw new Error('Unable to parse path data.');
  }
  return tokens;
}

function flipPathY(pathData) {
  const tokens = tokenizePath(pathData);
  const output = [];
  let index = 0;
  while (index < tokens.length) {
    const command = tokens[index++];
    const upper = command.toUpperCase();
    output.push(upper);
    if (upper === 'Z') continue;
    const arity = upper === 'M' || upper === 'L' ? 2 : upper === 'Q' ? 4 : 6;
    const values = [];
    for (let i = 0; i < arity; i += 1) {
      const value = Number(tokens[index++]);
      values.push(i % 2 === 1 ? -value : value);
    }
    output.push(values.join(' '));
  }
  return output.join('');
}

function parseCodepoints(text) {
  return text
    .trim()
    .split(/\n/)
    .map((line) => {
      const [name, hex] = line.trim().split(/\s+/);
      return { name, codePoint: Number.parseInt(hex, 16) };
    });
}

async function raster(pathData) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 -960 960 960"><path d="${pathData}" fill="#000"/></svg>`;
  return sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer();
}

function mismatchRatio(a, b) {
  let mismatched = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs(a[i + 3] - b[i + 3]) > 40) mismatched += 1;
  }
  return mismatched / (a.length / 4);
}

const [fontResponse, codepointsResponse] = await Promise.all([
  fetch(FONT_URL),
  fetch(CODEPOINTS_URL),
]);
if (!fontResponse.ok || !codepointsResponse.ok) {
  throw new Error('Failed to download Material Symbols sources.');
}

const font = fontkit.create(Buffer.from(await fontResponse.arrayBuffer()));
const icons = new Map(parseCodepoints(await codepointsResponse.text()).map((icon) => [icon.name, icon]));
const regularFont = font.getVariation({ FILL: 0, GRAD: -25, opsz: 24, wght: 400 });
const filledFont = font.getVariation({ FILL: 1, GRAD: -25, opsz: 24, wght: 400 });

let failed = 0;
for (const name of VALIDATION_ICONS) {
  const icon = icons.get(name);
  if (!icon) throw new Error(`Missing ${name} in codepoints.`);

  for (const filled of [false, true]) {
    const file = filled ? `${name}_gradN25fill1_24px.svg` : `${name}_gradN25_24px.svg`;
    const svgResponse = await fetch(`${SVG_BASE_URL}/${name}/materialsymbolsrounded/${file}`);
    if (!svgResponse.ok) throw new Error(`Missing official SVG ${file}`);
    const svg = await svgResponse.text();
    const officialPath = svg.match(/\sd="([^"]+)"/)[1];
    const instance = filled ? filledFont : regularFont;
    const extracted = flipPathY(instance.layout(String.fromCodePoint(icon.codePoint)).glyphs[0].path.toSVG());
    const ratio = mismatchRatio(await raster(officialPath), await raster(extracted));
    const label = `${name} ${filled ? 'Filled' : 'Regular'}`;
    if (ratio > 0.01) {
      failed += 1;
      console.error(`FAIL ${label} mismatch ${(ratio * 100).toFixed(2)}%`);
    } else {
      console.log(`OK   ${label}`);
    }
  }
}

if (failed > 0) {
  throw new Error(`${failed} validation comparisons failed.`);
}

console.log('All validation icons match Google Material Symbols.');
