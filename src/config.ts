export const PAGE_NAME = 'Material Symbols Rounded';

export const FONT_URL =
  'https://raw.githubusercontent.com/google/material-design-icons/master/variablefont/MaterialSymbolsRounded%5BFILL%2CGRAD%2Copsz%2Cwght%5D.ttf';

export const CODEPOINTS_URL =
  'https://raw.githubusercontent.com/google/material-design-icons/master/variablefont/MaterialSymbolsRounded%5BFILL%2CGRAD%2Copsz%2Cwght%5D.codepoints';

export const METADATA_URL =
  'https://fonts.google.com/metadata/icons?key=material_symbols&incomplete=true';

export const SITE_TAGS_URL =
  'https://fonts.google.com/_/GoogleFontsCatalogUi/data/batchexecute?rpcids=DKYLlb&source-path=%2Ficons&hl=en-US&rt=c';

export const SITE_TAGS_FAMILY = 'Material Symbols Rounded';

export const SVG_BASE_URL =
  'https://raw.githubusercontent.com/google/material-design-icons/master/symbols/web';

export const FONT_AXES = {
  FILL_REGULAR: 0,
  FILL_FILLED: 1,
} as const;

export const ICON_SIZES = [20, 24, 40, 48] as const;
export const ICON_WEIGHTS = [100, 200, 300, 400, 500, 600, 700] as const;
export const ICON_GRADES = [-25, 0, 200] as const;

export type IconSize = (typeof ICON_SIZES)[number];
export type IconWeight = (typeof ICON_WEIGHTS)[number];
export type IconGrade = (typeof ICON_GRADES)[number];

export type IconStyle = {
  size: IconSize;
  weight: IconWeight;
  grade: IconGrade;
};

export const DEFAULT_ICON_STYLE: IconStyle = {
  size: 24,
  weight: 400,
  grade: -25,
};

export const ICON_SIZE = DEFAULT_ICON_STYLE.size;
export const FONT_UNITS_PER_EM = 960;

export const GENERATE_CHECK_ICON = 'home';

export const PLUGIN_DATA_KEY = 'materialSymbolsRounded';
export const PLUGIN_CATEGORY_KEY = 'materialSymbolsCategory';
export const PLUGIN_STYLE_KEY = 'materialSymbolsStyle';
export const STORAGE_KEY = 'materialSymbols.selectedCategories';
export const MODE_STORAGE_KEY = 'materialSymbols.mode';

export const GRID = {
  columns: 10,
  originX: 48,
  originY: 48,
  sectionPad: 40,
  sectionGap: 64,
  gapX: 28,
  gapY: 28,
  variantGap: 8,
} as const;

export function isIconSize(value: number): value is IconSize {
  return (ICON_SIZES as readonly number[]).includes(value);
}

export function isIconWeight(value: number): value is IconWeight {
  return (ICON_WEIGHTS as readonly number[]).includes(value);
}

export function isIconGrade(value: number): value is IconGrade {
  return (ICON_GRADES as readonly number[]).includes(value);
}

export function normalizeIconStyle(
  value: { size?: number; weight?: number; grade?: number } | null | undefined,
): IconStyle {
  const size = value?.size;
  const weight = value?.weight;
  const grade = value?.grade;
  return {
    size: typeof size === 'number' && isIconSize(size) ? size : DEFAULT_ICON_STYLE.size,
    weight: typeof weight === 'number' && isIconWeight(weight) ? weight : DEFAULT_ICON_STYLE.weight,
    grade: typeof grade === 'number' && isIconGrade(grade) ? grade : DEFAULT_ICON_STYLE.grade,
  };
}

export function styleKey(style: IconStyle): string {
  return `${style.size},${style.weight},${style.grade}`;
}

export function parseStyleKey(value: string): IconStyle | null {
  const [sizeText, weightText, gradeText] = value.split(',');
  const size = Number(sizeText);
  const weight = Number(weightText);
  const grade = Number(gradeText);
  if (!isIconSize(size) || !isIconWeight(weight) || !isIconGrade(grade)) {
    return null;
  }
  return { size, weight, grade };
}

export function stylesMatch(left: IconStyle, right: IconStyle): boolean {
  return styleKey(left) === styleKey(right);
}

export function isDefaultStyle(style: IconStyle): boolean {
  return stylesMatch(style, DEFAULT_ICON_STYLE);
}

export function officialSvgFile(name: string, filled: boolean, style: IconStyle): string {
  const parts: string[] = [];
  if (style.weight !== 400) {
    parts.push(`wght${style.weight}`);
  }
  if (style.grade === -25) {
    parts.push('gradN25');
  } else if (style.grade !== 0) {
    parts.push(`grad${style.grade}`);
  }
  if (filled) {
    parts.push('fill1');
  }
  const modifiers = parts.length > 0 ? `_${parts.join('')}` : '';
  return `${name}${modifiers}_${style.size}px.svg`;
}

export function componentSetSize(size: number): { width: number; height: number } {
  return {
    width: size * 2 + GRID.variantGap,
    height: size,
  };
}
