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

export type DescriptionUpdate = {
  name: string;
  description: string;
};

export type ImportIcon = ExtractedIcon | DescriptionUpdate;

export function isExtractedIcon(icon: ImportIcon): icon is ExtractedIcon {
  return 'regularPath' in icon && 'filledPath' in icon;
}

export type IconStyleMessage = {
  size: number;
  weight: number;
  grade: number;
};

export type UiToPluginMessage =
  | { type: 'ready' }
  | { type: 'resize'; height: number }
  | { type: 'settings'; categories: string[]; mode: 'categories' | 'search' }
  | { type: 'ui-progress'; label: string; current: number; total: number }
  | { type: 'prepare-generate'; style: IconStyleMessage }
  | { type: 'generate-start'; total: number; style: IconStyleMessage }
  | { type: 'import-batch'; icons: ImportIcon[] }
  | { type: 'import-complete' }
  | { type: 'cancel-generate' }
  | { type: 'cancel' }
  | { type: 'error'; message: string };

export type PluginToUiMessage =
  | {
      type: 'init';
      selectedCategories: string[] | null;
      mode: 'categories' | 'search' | null;
    }
  | { type: 'generate-ready'; existingNames: string[] }
  | { type: 'batch-done'; processed: number; total: number }
  | {
      type: 'progress';
      label: string;
      current: number;
      total: number;
    }
  | {
      type: 'complete';
      imported: number;
      skipped: number;
      total: number;
    }
  | { type: 'cancelled' }
  | { type: 'error'; message: string };
