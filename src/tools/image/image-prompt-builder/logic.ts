import {
  assemblePrompt,
  defaultStyleDatabase,
  type AssemblePromptResult,
  type CategorySelection,
  type StyleCategory,
  type StyleDatabase,
  type StylePrompt,
} from '@/lib/prompt-styles';

export const styleDatabase: StyleDatabase = defaultStyleDatabase;

export interface PromptBuilderState {
  baseSubject: string;
  globalNegativePrompt: string;
  includeNegativeBlock: boolean;
  categories: Record<string, CategorySelection>;
}

export function createInitialBuilderState(db: StyleDatabase = styleDatabase): PromptBuilderState {
  const categories: Record<string, CategorySelection> = {};
  for (const category of db.categories) {
    categories[category.id] = {
      promptId: null,
      promptIds: [],
      customText: '',
      selectedNegatives: [],
      customNegativeText: '',
    };
  }
  return {
    baseSubject: '',
    globalNegativePrompt: '',
    includeNegativeBlock: true,
    categories,
  };
}

export function getSortedCategories(db: StyleDatabase = styleDatabase): StyleCategory[] {
  return [...db.categories].sort((a, b) => a.order - b.order);
}

export function getPromptsForCategory(
  categoryId: string,
  db: StyleDatabase = styleDatabase,
): StylePrompt[] {
  return db.prompts
    .filter((prompt) => prompt.categoryId === categoryId)
    .sort((a, b) => a.order - b.order);
}

export function buildAssembledPrompt(
  state: PromptBuilderState,
  db: StyleDatabase = styleDatabase,
): AssemblePromptResult {
  return assemblePrompt(
    db,
    {
      baseSubject: state.baseSubject,
      globalNegativePrompt: state.globalNegativePrompt,
      categories: state.categories,
    },
    {
      includeNegativeBlock: state.includeNegativeBlock,
      strict: false,
    },
  );
}

export function countConfiguredCategories(
  state: PromptBuilderState,
  db: StyleDatabase = styleDatabase,
): number {
  let count = 0;
  for (const category of db.categories) {
    const sel = state.categories[category.id];
    const hasPreset = Boolean(
      (sel?.promptId && sel.promptId.trim().length > 0) ||
      (sel?.promptIds && sel.promptIds.length > 0),
    );
    const hasCustom = Boolean(sel?.customText && sel.customText.trim().length > 0);
    const hasNegs = Boolean(
      (sel?.selectedNegatives && sel.selectedNegatives.length > 0) ||
      (sel?.customNegativeText && sel.customNegativeText.trim().length > 0),
    );
    if (hasPreset || hasCustom || hasNegs) count++;
  }
  return count;
}

export function randomizeBuilderSelections(
  state: PromptBuilderState,
  db: StyleDatabase = styleDatabase,
  randomFn: () => number = Math.random,
): PromptBuilderState {
  const nextCategories: Record<string, CategorySelection> = { ...state.categories };
  for (const category of db.categories) {
    const options = getPromptsForCategory(category.id, db);
    if (options.length === 0) continue;
    const index = Math.min(options.length - 1, Math.floor(randomFn() * options.length));
    const chosen = options[index];
    const existing = state.categories[category.id];
    if (category.selectionMode === 'multiple') {
      nextCategories[category.id] = {
        promptId: null,
        promptIds: chosen ? [chosen.id] : [],
        customText: existing?.customText ?? '',
        selectedNegatives: existing?.selectedNegatives ?? [],
        customNegativeText: existing?.customNegativeText ?? '',
      };
    } else {
      nextCategories[category.id] = {
        promptId: chosen ? chosen.id : null,
        promptIds: [],
        customText: existing?.customText ?? '',
        selectedNegatives: existing?.selectedNegatives ?? [],
        customNegativeText: existing?.customNegativeText ?? '',
      };
    }
  }
  return {
    ...state,
    categories: nextCategories,
  };
}

export function getPreviewImageUrl(prompt: StylePrompt, db: StyleDatabase = styleDatabase): string {
  const base = db.previewDefaults.publicBasePath.replace(/\/+$/, '');
  return `${base}/${prompt.previewFilename}`;
}

export function getStyleNegativeClauses(presets: StylePrompt | StylePrompt[] | null): string[] {
  if (!presets) return [];
  const list = Array.isArray(presets) ? presets : [presets];
  const seen = new Set<string>();
  const clauses: string[] = [];
  for (const preset of list) {
    if (!preset.negativePrompt) continue;
    for (const raw of preset.negativePrompt.split(',')) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      clauses.push(trimmed);
    }
  }
  return clauses;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}
