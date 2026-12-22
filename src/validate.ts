import { FONT_UNITS_PER_EM, SVG_BASE_URL, VALIDATION_ICONS } from './config';
import { parseSvgPath } from './extract';

const RASTER_SIZE = 128;
const MAX_MISMATCH_RATIO = 0.01;

export type ExtractFn = (name: string) => { regularPath: string; filledPath: string };

export async function validateExtractedGeometry(
  extract: ExtractFn,
  onProgress?: (message: string) => void,
): Promise<void> {
  for (const name of VALIDATION_ICONS) {
    onProgress?.(`Validating ${name}`);
    const extracted = extract(name);

    await compareAgainstOfficial(name, false, extracted.regularPath);
    await compareAgainstOfficial(name, true, extracted.filledPath);
  }
}

async function compareAgainstOfficial(
  name: string,
  filled: boolean,
  extractedPath: string,
): Promise<void> {
  const file = filled ? `${name}_gradN25fill1_24px.svg` : `${name}_gradN25_24px.svg`;
  const url = `${SVG_BASE_URL}/${name}/materialsymbolsrounded/${file}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not download official SVG for ${name} (${response.status}).`);
  }

  const official = parseSvgPath(await response.text());
  if (official.viewBox !== `0 -${FONT_UNITS_PER_EM} ${FONT_UNITS_PER_EM} ${FONT_UNITS_PER_EM}`) {
    throw new Error(`Official SVG for ${name} does not use the Material Symbols 960 viewBox.`);
  }

  const mismatchRatio = comparePaths(official.path, extractedPath);
  if (mismatchRatio > MAX_MISMATCH_RATIO) {
    const variant = filled ? 'Filled' : 'Regular';
    throw new Error(
      `Extracted geometry for ${name} (${variant}) does not match Google's Material Symbols.`,
    );
  }
}

function comparePaths(officialPath: string, extractedPath: string): number {
  const official = rasterize(officialPath);
  const extracted = rasterize(extractedPath);
  let mismatched = 0;
  const pixels = official.data.length / 4;

  for (let i = 0; i < official.data.length; i += 4) {
    if (Math.abs(official.data[i + 3] - extracted.data[i + 3]) > 40) {
      mismatched += 1;
    }
  }

  return mismatched / pixels;
}

function rasterize(pathData: string): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = RASTER_SIZE;
  canvas.height = RASTER_SIZE;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('Canvas is unavailable for geometry validation.');
  }

  context.clearRect(0, 0, RASTER_SIZE, RASTER_SIZE);
  context.save();
  context.scale(RASTER_SIZE / FONT_UNITS_PER_EM, RASTER_SIZE / FONT_UNITS_PER_EM);
  context.translate(0, FONT_UNITS_PER_EM);
  context.fillStyle = '#000000';
  context.fill(new Path2D(pathData));
  context.restore();
  return context.getImageData(0, 0, RASTER_SIZE, RASTER_SIZE);
}
