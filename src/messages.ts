import type { ExtractedIcon } from './extract';

export type UiToPluginMessage =
  | { type: 'ready' }
  | { type: 'resize'; height: number }
  | { type: 'settings'; categories: string[]; mode: 'categories' | 'search' }
  | { type: 'ui-progress'; label: string; current: number; total: number }
  | { type: 'generate-start'; total: number; catalog: Record<string, string> }
  | { type: 'import-batch'; icons: ExtractedIcon[] }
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
