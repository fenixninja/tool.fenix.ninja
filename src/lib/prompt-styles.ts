import stylesData from '../../data/prompt-styles/styles.json';
import { code } from '@/lib/strings';

export const defaultStyleDatabase: StyleDatabase = stylesData as StyleDatabase;

export interface PreviewDefaults {
  baseSubject: string;
  outputDir: string;
  publicBasePath: string;
  imageExtension: string;
}

export interface StyleCategory {
  id: string;
  order: number;
  name: string;
  description: string;
  itemRange: [number, number];
  allowCustomText: boolean;
  selectionMode: 'single' | 'multiple';
  suggestedNegatives?: string[];
}

export interface StylePrompt {
  id: string;
  categoryId: string;
  order: number;
  title: string;
  aspect: string;
  coveredItems: number[];
  prompt: string;
  negativePrompt?: string;
  tags: string[];
  previewFilename: string;
}

export interface StyleDatabase {
  $schema?: string;
  schemaVersion: string;
  databaseVersion: string;
  previewDefaults: PreviewDefaults;
  categories: StyleCategory[];
  prompts: StylePrompt[];
}

export interface CategorySelection {
  promptId?: string | null;
  promptIds?: string[] | null;
  customText?: string | null;
  selectedNegatives?: string[] | null;
  customNegativeText?: string | null;
}

export interface PromptCompositionInput {
  /** Optional subject/scene text placed before style modifiers. */
  baseSubject?: string | null;
  /** Map keyed by category.id holding at most one selected promptId + optional customText. */
  categories: Record<string, CategorySelection | undefined>;
  /** Optional global negative prompt appended after category negative prompts. */
  globalNegativePrompt?: string | null;
}

export interface AssemblePromptOptions {
  /** When true (default), appends `\nNegative prompt: <negativePrompt>` to fullPrompt if non-empty. */
  includeNegativeBlock?: boolean;
  /** Throw on unknown categoryId or promptId belonging to wrong category (default: true). */
  strict?: boolean;
}

export interface PromptSegment {
  categoryId: string;
  categoryOrder: number;
  promptId: string | null;
  promptIds?: string[];
  promptText: string | null;
  customText: string | null;
  combinedText: string | null;
  negativeText: string | null;
}

export interface AssemblePromptResult {
  positivePrompt: string;
  negativePrompt: string;
  fullPrompt: string;
  segments: PromptSegment[];
}

export type ValidationIssueCode =
  | 'INVALID_ROOT'
  | 'INVALID_SCHEMA_VERSION'
  | 'INVALID_PREVIEW_DEFAULTS'
  | 'INVALID_CATEGORY'
  | 'DUPLICATE_CATEGORY_ID'
  | 'DUPLICATE_CATEGORY_ORDER'
  | 'INVALID_ITEM_RANGE'
  | 'INVALID_PROMPT'
  | 'DUPLICATE_PROMPT_ID'
  | 'DUPLICATE_PROMPT_ORDER'
  | 'UNKNOWN_CATEGORY_REF'
  | 'ITEM_OUT_OF_RANGE'
  | 'UNCOVERED_RANGE_ITEM'
  | 'INVALID_PREVIEW_FILENAME'
  | 'DUPLICATE_PREVIEW_FILENAME';

export interface ValidationIssue {
  code: ValidationIssueCode;
  path: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const KEBAB_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PREVIEW_FILENAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+$/;
const IMAGE_EXT_RE = /^[a-z0-9]+$/;
const PUBLIC_BASE_PATH_RE = /^\/[a-z0-9/_-]+$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

/**
 * Normalizes a prompt clause by trimming whitespace, collapsing internal
 * whitespace runs/newlines to a single space, and stripping redundant leading
 * or trailing comma/semicolon separators.
 */
export function normalizeClause(raw: string | null | undefined): string {
  if (raw == null) return '';
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^[,;\s]+|[,;\s]+$/g, '')
    .trim();
}

/**
 * Validates an unknown parsed JSON payload against the StyleDatabase contract,
 * structural invariants, unique IDs/orders/filenames, and 100% category itemRange coverage.
 */
export function validateStyleDatabase(database: unknown): ValidationResult {
  const issues: ValidationIssue[] = [];
  const push = (issueCode: ValidationIssueCode, path: string, message: string): void => {
    issues.push({ code: issueCode, path, message });
  };

  if (!isPlainObject(database)) {
    push('INVALID_ROOT', code`$`, code`Database root must be a plain JSON object.`);
    return { valid: false, issues };
  }

  if (database.$schema !== undefined && !isNonEmptyString(database.$schema)) {
    push('INVALID_ROOT', code`$schema`, code`$schema must be a non-empty string when present.`);
  }

  if (typeof database.schemaVersion !== 'string' || !SEMVER_RE.test(database.schemaVersion)) {
    push(
      'INVALID_SCHEMA_VERSION',
      code`schemaVersion`,
      code`schemaVersion must be a valid semantic version string (e.g. 1.0.0).`,
    );
  }

  if (typeof database.databaseVersion !== 'string' || !SEMVER_RE.test(database.databaseVersion)) {
    push(
      'INVALID_SCHEMA_VERSION',
      code`databaseVersion`,
      code`databaseVersion must be a valid semantic version string (e.g. 1.0.0).`,
    );
  }

  let validImageExtension: string | null = null;
  if (!isPlainObject(database.previewDefaults)) {
    push(
      'INVALID_PREVIEW_DEFAULTS',
      code`previewDefaults`,
      code`previewDefaults must be an object.`,
    );
  } else {
    const pd = database.previewDefaults;
    if (!isNonEmptyString(pd.baseSubject)) {
      push(
        'INVALID_PREVIEW_DEFAULTS',
        code`previewDefaults.baseSubject`,
        code`previewDefaults.baseSubject must be a non-empty string.`,
      );
    }
    if (!isNonEmptyString(pd.outputDir) || /^\s/.test(pd.outputDir)) {
      push(
        'INVALID_PREVIEW_DEFAULTS',
        code`previewDefaults.outputDir`,
        code`previewDefaults.outputDir must be a non-empty path string.`,
      );
    }
    if (typeof pd.publicBasePath !== 'string' || !PUBLIC_BASE_PATH_RE.test(pd.publicBasePath)) {
      push(
        'INVALID_PREVIEW_DEFAULTS',
        code`previewDefaults.publicBasePath`,
        code`previewDefaults.publicBasePath must start with '/' and contain only [a-z0-9/_-].`,
      );
    }
    if (typeof pd.imageExtension !== 'string' || !IMAGE_EXT_RE.test(pd.imageExtension)) {
      push(
        'INVALID_PREVIEW_DEFAULTS',
        code`previewDefaults.imageExtension`,
        code`previewDefaults.imageExtension must match ^[a-z0-9]+$.`,
      );
    } else {
      validImageExtension = pd.imageExtension;
    }
  }

  if (!Array.isArray(database.categories) || database.categories.length === 0) {
    push('INVALID_ROOT', code`categories`, code`categories must be a non-empty array.`);
  }
  if (!Array.isArray(database.prompts) || database.prompts.length === 0) {
    push('INVALID_ROOT', code`prompts`, code`prompts must be a non-empty array.`);
  }

  const validCategories = new Map<string, { itemRange: [number, number] | null }>();
  const seenCategoryIds = new Set<string>();
  const seenCategoryOrders = new Set<number>();

  if (Array.isArray(database.categories)) {
    database.categories.forEach((entry, index) => {
      const basePath = code`categories[${index}]`;
      if (!isPlainObject(entry)) {
        push('INVALID_CATEGORY', basePath, code`Category entry must be an object.`);
        return;
      }

      let validCatId: string | null = null;
      if (typeof entry.id !== 'string' || !KEBAB_ID_RE.test(entry.id)) {
        push(
          'INVALID_CATEGORY',
          code`${basePath}.id`,
          code`Category id must be a kebab-case string.`,
        );
      } else if (seenCategoryIds.has(entry.id)) {
        push(
          'DUPLICATE_CATEGORY_ID',
          code`${basePath}.id`,
          code`Duplicate category id "${entry.id}".`,
        );
      } else {
        seenCategoryIds.add(entry.id);
        validCatId = entry.id;
      }

      if (!isPositiveInt(entry.order)) {
        push(
          'INVALID_CATEGORY',
          code`${basePath}.order`,
          code`Category order must be a positive integer.`,
        );
      } else if (seenCategoryOrders.has(entry.order)) {
        push(
          'DUPLICATE_CATEGORY_ORDER',
          code`${basePath}.order`,
          code`Duplicate category order ${entry.order}.`,
        );
      } else {
        seenCategoryOrders.add(entry.order);
      }

      if (!isNonEmptyString(entry.name)) {
        push(
          'INVALID_CATEGORY',
          code`${basePath}.name`,
          code`Category name must be a non-empty string.`,
        );
      }

      if (!isNonEmptyString(entry.description)) {
        push(
          'INVALID_CATEGORY',
          code`${basePath}.description`,
          code`Category description must be a non-empty string.`,
        );
      }

      if (entry.allowCustomText !== true) {
        push(
          'INVALID_CATEGORY',
          code`${basePath}.allowCustomText`,
          code`Category allowCustomText must be true.`,
        );
      }

      if (entry.selectionMode !== 'single' && entry.selectionMode !== 'multiple') {
        push(
          'INVALID_CATEGORY',
          code`${basePath}.selectionMode`,
          code`Category selectionMode must be "single" or "multiple".`,
        );
      }

      let validRange: [number, number] | null = null;
      if (
        !Array.isArray(entry.itemRange) ||
        entry.itemRange.length !== 2 ||
        !isPositiveInt(entry.itemRange[0]) ||
        !isPositiveInt(entry.itemRange[1]) ||
        entry.itemRange[0] > entry.itemRange[1]
      ) {
        push(
          'INVALID_ITEM_RANGE',
          code`${basePath}.itemRange`,
          code`Category itemRange must be a [min, max] tuple of positive integers with min <= max.`,
        );
      } else {
        validRange = [entry.itemRange[0], entry.itemRange[1]];
      }

      if (validCatId !== null) {
        validCategories.set(validCatId, { itemRange: validRange });
      }
    });
  }

  const seenPromptIds = new Set<string>();
  const seenPreviewFilenames = new Set<string>();
  const ordersByCategory = new Map<string, Set<number>>();
  const titlesByCategory = new Map<string, Set<string>>();
  const coveredByCategory = new Map<string, Set<number>>();

  if (Array.isArray(database.prompts)) {
    database.prompts.forEach((entry, index) => {
      const basePath = code`prompts[${index}]`;
      if (!isPlainObject(entry)) {
        push('INVALID_PROMPT', basePath, code`Prompt entry must be an object.`);
        return;
      }

      let validPromptId: string | null = null;
      if (typeof entry.id !== 'string' || !KEBAB_ID_RE.test(entry.id)) {
        push('INVALID_PROMPT', code`${basePath}.id`, code`Prompt id must be a kebab-case string.`);
      } else if (seenPromptIds.has(entry.id)) {
        push('DUPLICATE_PROMPT_ID', code`${basePath}.id`, code`Duplicate prompt id "${entry.id}".`);
      } else {
        seenPromptIds.add(entry.id);
        validPromptId = entry.id;
      }

      let validCategoryRef: string | null = null;
      if (typeof entry.categoryId !== 'string' || !KEBAB_ID_RE.test(entry.categoryId)) {
        push(
          'INVALID_PROMPT',
          code`${basePath}.categoryId`,
          code`Prompt categoryId must be a kebab-case string.`,
        );
      } else if (!validCategories.has(entry.categoryId)) {
        push(
          'UNKNOWN_CATEGORY_REF',
          code`${basePath}.categoryId`,
          code`Prompt references unknown categoryId "${entry.categoryId}".`,
        );
      } else {
        validCategoryRef = entry.categoryId;
      }

      if (!isPositiveInt(entry.order)) {
        push(
          'INVALID_PROMPT',
          code`${basePath}.order`,
          code`Prompt order must be a positive integer.`,
        );
      } else if (validCategoryRef !== null) {
        let catOrders = ordersByCategory.get(validCategoryRef);
        if (!catOrders) {
          catOrders = new Set();
          ordersByCategory.set(validCategoryRef, catOrders);
        }
        if (catOrders.has(entry.order)) {
          push(
            'DUPLICATE_PROMPT_ORDER',
            code`${basePath}.order`,
            code`Duplicate prompt order ${entry.order} in category "${validCategoryRef}".`,
          );
        } else {
          catOrders.add(entry.order);
        }
      }

      if (!isNonEmptyString(entry.title)) {
        push(
          'INVALID_PROMPT',
          code`${basePath}.title`,
          code`Prompt title must be a non-empty string.`,
        );
      } else if (validCategoryRef !== null) {
        let catTitles = titlesByCategory.get(validCategoryRef);
        if (!catTitles) {
          catTitles = new Set();
          titlesByCategory.set(validCategoryRef, catTitles);
        }
        const normalizedTitle = entry.title.trim().toLowerCase();
        if (catTitles.has(normalizedTitle)) {
          push(
            'INVALID_PROMPT',
            code`${basePath}.title`,
            code`Duplicate prompt title "${entry.title}" in category "${validCategoryRef}".`,
          );
        } else {
          catTitles.add(normalizedTitle);
        }
      }

      if (!isNonEmptyString(entry.aspect)) {
        push(
          'INVALID_PROMPT',
          code`${basePath}.aspect`,
          code`Prompt aspect must be a non-empty string.`,
        );
      }

      if (!isNonEmptyString(entry.prompt)) {
        push(
          'INVALID_PROMPT',
          code`${basePath}.prompt`,
          code`Prompt text must be a non-empty string.`,
        );
      }

      if (entry.negativePrompt !== undefined && !isNonEmptyString(entry.negativePrompt)) {
        push(
          'INVALID_PROMPT',
          code`${basePath}.negativePrompt`,
          code`Prompt negativePrompt must be a non-empty string when present.`,
        );
      }

      if (!Array.isArray(entry.tags) || entry.tags.length === 0) {
        push(
          'INVALID_PROMPT',
          code`${basePath}.tags`,
          code`Prompt tags must be a non-empty array of kebab-case strings.`,
        );
      } else {
        const seenTags = new Set<string>();
        for (const tag of entry.tags) {
          if (typeof tag !== 'string' || !KEBAB_ID_RE.test(tag) || seenTags.has(tag)) {
            push(
              'INVALID_PROMPT',
              code`${basePath}.tags`,
              code`Prompt tags must contain unique kebab-case strings.`,
            );
            break;
          }
          seenTags.add(tag);
        }
      }

      if (!Array.isArray(entry.coveredItems) || entry.coveredItems.length === 0) {
        push(
          'INVALID_PROMPT',
          code`${basePath}.coveredItems`,
          code`Prompt coveredItems must be a non-empty array of positive integers.`,
        );
      } else {
        const seenItems = new Set<number>();
        const categoryRange =
          validCategoryRef !== null
            ? (validCategories.get(validCategoryRef)?.itemRange ?? null)
            : null;
        let categoryCovered =
          validCategoryRef !== null ? coveredByCategory.get(validCategoryRef) : undefined;
        if (validCategoryRef !== null && !categoryCovered) {
          categoryCovered = new Set();
          coveredByCategory.set(validCategoryRef, categoryCovered);
        }

        for (let itemIndex = 0; itemIndex < entry.coveredItems.length; itemIndex += 1) {
          const item = entry.coveredItems[itemIndex];
          if (!isPositiveInt(item) || seenItems.has(item)) {
            push(
              'INVALID_PROMPT',
              code`${basePath}.coveredItems[${itemIndex}]`,
              code`coveredItems must contain unique positive integers.`,
            );
            continue;
          }
          seenItems.add(item);

          if (categoryRange && (item < categoryRange[0] || item > categoryRange[1])) {
            push(
              'ITEM_OUT_OF_RANGE',
              code`${basePath}.coveredItems[${itemIndex}]`,
              code`Item ${item} is outside category "${validCategoryRef}" itemRange [${categoryRange[0]}, ${categoryRange[1]}].`,
            );
          } else if (categoryCovered) {
            categoryCovered.add(item);
          }
        }
      }

      if (
        typeof entry.previewFilename !== 'string' ||
        !PREVIEW_FILENAME_RE.test(entry.previewFilename)
      ) {
        push(
          'INVALID_PREVIEW_FILENAME',
          code`${basePath}.previewFilename`,
          code`previewFilename must match ^[a-z0-9]+(?:-[a-z0-9]+)*\\.[a-z0-9]+$.`,
        );
      } else {
        if (
          validPromptId !== null &&
          validImageExtension !== null &&
          entry.previewFilename !== code`${validPromptId}.${validImageExtension}`
        ) {
          push(
            'INVALID_PREVIEW_FILENAME',
            code`${basePath}.previewFilename`,
            code`previewFilename must equal "${validPromptId}.${validImageExtension}".`,
          );
        }
        if (seenPreviewFilenames.has(entry.previewFilename)) {
          push(
            'DUPLICATE_PREVIEW_FILENAME',
            code`${basePath}.previewFilename`,
            code`Duplicate previewFilename "${entry.previewFilename}".`,
          );
        } else {
          seenPreviewFilenames.add(entry.previewFilename);
        }
      }
    });
  }

  for (const [categoryId, categoryInfo] of validCategories.entries()) {
    const range = categoryInfo.itemRange;
    if (!range) continue;
    const covered = coveredByCategory.get(categoryId) ?? new Set<number>();
    for (let item = range[0]; item <= range[1]; item += 1) {
      if (!covered.has(item)) {
        push(
          'UNCOVERED_RANGE_ITEM',
          code`categories.${categoryId}.itemRange`,
          code`Category "${categoryId}" itemRange item ${item} is not covered by any prompt.`,
        );
      }
    }
  }

  return {
    valid: issues.length === 0,
    issues,
  };
}

/**
 * Deterministically assembles a final prompt from a base subject, per-category
 * preset selections, optional per-category customText, and optional negative prompts.
 */
export function assemblePrompt(
  database: StyleDatabase,
  input: PromptCompositionInput,
  options?: AssemblePromptOptions,
): AssemblePromptResult {
  const strict = options?.strict ?? true;
  const includeNegativeBlock = options?.includeNegativeBlock ?? true;

  const categoryById = new Map<string, StyleCategory>();
  for (const category of database.categories) {
    categoryById.set(category.id, category);
  }

  const promptById = new Map<string, StylePrompt>();
  for (const promptEntry of database.prompts) {
    promptById.set(promptEntry.id, promptEntry);
  }

  if (strict) {
    for (const [categoryId, selection] of Object.entries(input.categories)) {
      if (!categoryById.has(categoryId)) {
        throw new Error(`Unknown category id "${categoryId}" in prompt selection.`);
      }
      const idsToCheck: string[] = [];
      const trimmedPromptId = selection?.promptId?.trim() ?? '';
      if (trimmedPromptId.length > 0) idsToCheck.push(trimmedPromptId);
      if (Array.isArray(selection?.promptIds)) {
        for (const id of selection.promptIds) {
          const trimmed = id?.trim() ?? '';
          if (trimmed.length > 0) idsToCheck.push(trimmed);
        }
      }
      for (const id of idsToCheck) {
        const promptEntry = promptById.get(id);
        if (!promptEntry) {
          throw new Error(`Unknown prompt id "${id}" for category "${categoryId}".`);
        }
        if (promptEntry.categoryId !== categoryId) {
          throw new Error(
            `Prompt "${id}" belongs to category "${promptEntry.categoryId}", not "${categoryId}".`,
          );
        }
      }
    }
  }

  const normalizedBaseSubject = normalizeClause(input.baseSubject);
  const sortedCategories = [...database.categories].sort((a, b) => a.order - b.order);

  const segments: PromptSegment[] = [];
  const positiveParts: string[] = [];
  if (normalizedBaseSubject.length > 0) {
    positiveParts.push(normalizedBaseSubject);
  }

  const negativeSources: string[] = [];

  for (const category of sortedCategories) {
    const selection = Object.hasOwn(input.categories, category.id)
      ? input.categories[category.id]
      : undefined;
    const resolvedEntries: StylePrompt[] = [];
    const seenIds = new Set<string>();
    const rawIds: string[] = [];
    if (category.selectionMode === 'multiple' && Array.isArray(selection?.promptIds)) {
      rawIds.push(...selection.promptIds);
    }
    if (selection?.promptId) {
      rawIds.push(selection.promptId);
    }

    for (const rawId of rawIds) {
      const trimmed = rawId?.trim() ?? '';
      if (trimmed.length === 0 || seenIds.has(trimmed)) continue;
      const candidate = promptById.get(trimmed);
      if (candidate && candidate.categoryId === category.id) {
        seenIds.add(trimmed);
        resolvedEntries.push(candidate);
        if (category.selectionMode === 'single') break;
      }
    }

    const promptId = resolvedEntries[0]?.id ?? null;
    const normalizedPromptParts = resolvedEntries
      .map((entry) => normalizeClause(entry.prompt))
      .filter((text) => text.length > 0);
    const promptText = normalizedPromptParts.length > 0 ? normalizedPromptParts.join(', ') : null;

    const normalizedCustomText = normalizeClause(selection?.customText);
    const customText = normalizedCustomText.length > 0 ? normalizedCustomText : null;

    const combinedParts = [promptText, customText].filter((part): part is string => part !== null);
    const combinedText = combinedParts.length > 0 ? combinedParts.join(', ') : null;

    if (combinedText !== null) {
      positiveParts.push(combinedText);
    }

    const negativeParts: string[] = [];
    for (const entry of resolvedEntries) {
      const normalizedPromptNegative = normalizeClause(entry.negativePrompt);
      if (normalizedPromptNegative.length > 0) {
        negativeParts.push(normalizedPromptNegative);
      }
    }
    if (Array.isArray(selection?.selectedNegatives)) {
      for (const neg of selection.selectedNegatives) {
        const normalizedNeg = normalizeClause(neg);
        if (normalizedNeg.length > 0) {
          negativeParts.push(normalizedNeg);
        }
      }
    }
    const normalizedCustomNegative = normalizeClause(selection?.customNegativeText);
    if (normalizedCustomNegative.length > 0) {
      negativeParts.push(normalizedCustomNegative);
    }
    const negativeText = negativeParts.length > 0 ? negativeParts.join(', ') : null;
    if (negativeText !== null) {
      negativeSources.push(negativeText);
    }

    const segment: PromptSegment = {
      categoryId: category.id,
      categoryOrder: category.order,
      promptId,
      promptText,
      customText,
      combinedText,
      negativeText,
    };
    if (category.selectionMode === 'multiple') {
      segment.promptIds = resolvedEntries.map((entry) => entry.id);
    }
    segments.push(segment);
  }

  const normalizedGlobalNegative = normalizeClause(input.globalNegativePrompt);
  if (normalizedGlobalNegative.length > 0) {
    negativeSources.push(normalizedGlobalNegative);
  }

  const seenNegatives = new Set<string>();
  const negativeClauses: string[] = [];
  for (const source of negativeSources) {
    for (const rawClause of source.split(',')) {
      const clause = normalizeClause(rawClause);
      if (clause.length === 0) continue;
      const key = clause.toLowerCase();
      if (seenNegatives.has(key)) continue;
      seenNegatives.add(key);
      negativeClauses.push(clause);
    }
  }

  const positivePrompt = positiveParts.join(', ');
  const negativePrompt = negativeClauses.join(', ');
  const fullPrompt =
    includeNegativeBlock && negativePrompt.length > 0
      ? code`${positivePrompt}\nNegative prompt: ${negativePrompt}`
      : positivePrompt;

  return {
    positivePrompt,
    negativePrompt,
    fullPrompt,
    segments,
  };
}
