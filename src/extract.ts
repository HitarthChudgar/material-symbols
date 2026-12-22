import * as fontkit from 'fontkit';
import type { Font } from 'fontkit';
import { FONT_AXES } from './config';

export type IconDefinition = {
  name: string;
  codePoint: number;
};

export type ExtractedIcon = {
  name: string;
  category: string;
  description: string;
  regularPath: string;
  filledPath: string;
};

export function parseCodepoints(text: string): IconDefinition[] {
  const icons: IconDefinition[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    const [name, hex] = line.split(/\s+/);
    if (!name || !hex) {
      throw new Error("Couldn't read Google's icon list. Try again.");
    }

    const codePoint = Number.parseInt(hex, 16);
    if (!Number.isFinite(codePoint)) {
      throw new Error("Couldn't read Google's icon list. Try again.");
    }

    icons.push({ name, codePoint });
  }

  icons.sort((a, b) => a.name.localeCompare(b.name));
  return icons;
}

export function createExtractor(fontBuffer: ArrayBuffer) {
  const created = fontkit.create(new Uint8Array(fontBuffer));
  if (!('layout' in created) || !('getVariation' in created)) {
    throw new Error("Couldn't read the icon font. Try again.");
  }
  const font = created;
  assertMaterialSymbolsFont(font);

  const regularFont = font.getVariation({
    FILL: FONT_AXES.FILL_REGULAR,
    GRAD: FONT_AXES.GRAD,
    opsz: FONT_AXES.opsz,
    wght: FONT_AXES.wght,
  });
  const filledFont = font.getVariation({
    FILL: FONT_AXES.FILL_FILLED,
    GRAD: FONT_AXES.GRAD,
    opsz: FONT_AXES.opsz,
    wght: FONT_AXES.wght,
  });

  return {
    extract(icon: IconDefinition, category: string, description = ''): ExtractedIcon {
      return {
        name: icon.name,
        category,
        description,
        regularPath: extractPath(regularFont, icon),
        filledPath: extractPath(filledFont, icon),
      };
    },
  };
}

function assertMaterialSymbolsFont(font: Font): void {
  if (font.unitsPerEm !== 960) {
    throw new Error("Couldn't read the icon font. Try again.");
  }

  const axes = font.variationAxes;
  for (const tag of ['FILL', 'GRAD', 'opsz', 'wght']) {
    if (!axes[tag]) {
      throw new Error("Couldn't read the icon font. Try again.");
    }
  }
}

function extractPath(font: Font, icon: IconDefinition): string {
  const run = font.layout(String.fromCodePoint(icon.codePoint));
  const glyph = run.glyphs[0];
  if (!glyph) {
    throw new Error(`Couldn't draw ${icon.name}. Try again.`);
  }

  const path = glyph.path.toSVG();
  if (!path) {
    throw new Error(`Couldn't draw ${icon.name}. Try again.`);
  }

  return flipPathY(path);
}

export function flipPathY(pathData: string): string {
  const tokens = tokenizePath(pathData);
  const output: string[] = [];
  let index = 0;

  while (index < tokens.length) {
    const command = tokens[index++];
    if (!command || !/^[MLQCZ]$/i.test(command)) {
      throw new Error("Couldn't draw the icons. Try again.");
    }

    const upper = command.toUpperCase();
    output.push(upper);

    if (upper === 'Z') {
      continue;
    }

    const arity = upper === 'M' || upper === 'L' ? 2 : upper === 'Q' ? 4 : 6;
    const values: number[] = [];
    for (let i = 0; i < arity; i += 1) {
      const token = tokens[index++];
      const value = Number(token);
      if (!Number.isFinite(value)) {
        throw new Error("Couldn't draw the icons. Try again.");
      }
      values.push(i % 2 === 1 ? -value : value);
    }
    output.push(values.join(' '));
  }

  return output.join('');
}

function tokenizePath(pathData: string): string[] {
  const tokens = pathData.match(/[MLQCZmlqcz]|-?\d*\.?\d+(?:e[-+]?\d+)?/g);
  if (!tokens || tokens.length === 0) {
    throw new Error("Couldn't draw the icons. Try again.");
  }
  return tokens;
}

export function parseSvgPath(svg: string): { viewBox: string | null; path: string } {
  const viewBoxMatch = svg.match(/viewBox="([^"]+)"/);
  const pathMatch = svg.match(/\sd="([^"]+)"/);
  if (!pathMatch) {
    throw new Error("Couldn't check the icons against Google's drawings. Try again.");
  }
  return {
    viewBox: viewBoxMatch ? viewBoxMatch[1] : null,
    path: pathMatch[1],
  };
}
