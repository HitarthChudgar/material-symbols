import {
  DEFAULT_ICON_STYLE,
  FONT_UNITS_PER_EM,
  GENERATE_CHECK_ICON,
  SVG_BASE_URL,
  officialSvgFile,
  type IconStyle,
} from './config';
import { parseSvgPath } from './extract';

const RASTER_SIZE = 128;
const MAX_MISMATCH_RATIO = 0.01;

export type ExtractFn = (name: string) => { regularPath: string; filledPath: string };

export async function validateExtractedGeometry(
  extract: ExtractFn,
  style: IconStyle = DEFAULT_ICON_STYLE,
  onProgress?: (message: string) => void,
): Promise<void> {
  onProgress?.('Checking the icons…');
  const extracted = extract(GENERATE_CHECK_ICON);
  await compareAgainstOfficial(GENERATE_CHECK_ICON, false, extracted.regularPath, style);
  await compareAgainstOfficial(GENERATE_CHECK_ICON, true, extracted.filledPath, style);
}

async function compareAgainstOfficial(
  name: string,
  filled: boolean,
  extractedPath: string,
  style: IconStyle,
): Promise<void> {
  const file = officialSvgFile(name, filled, style);
  const url = `${SVG_BASE_URL}/${name}/materialsymbolsrounded/${file}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("Couldn't check the icons against Google's drawings. Try again.");
  }

  const official = parseSvgPath(await response.text());
  if (official.viewBox !== `0 -${FONT_UNITS_PER_EM} ${FONT_UNITS_PER_EM} ${FONT_UNITS_PER_EM}`) {
    throw new Error("The icons didn't match Google's drawings. Try again.");
  }

  const mismatchRatio = comparePaths(official.path, extractedPath);
  if (mismatchRatio > MAX_MISMATCH_RATIO) {
    throw new Error("The icons didn't match Google's drawings. Try again.");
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
    throw new Error("Couldn't check the icons. Try again.");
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
