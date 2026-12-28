import { defineStrings } from '@/lib/strings';

/** Every word this tool shows. Use them as s.<key>; lint rejects text written anywhere else. */
export const s = defineStrings('image/image-prompt-builder', {
  baseSubjectLabel: 'Base subject or scene',
  baseSubjectPlaceholder:
    'e.g. A master watchmaker inspecting an engraved brass pocket watch at an oak workbench...',
  baseSubjectHint:
    'Placed first in the assembled prompt. Leave empty to copy style modifiers only.',
  useExampleSubject: 'Use sample subject',
  globalNegativeLabel: 'Global negative prompt (optional)',
  globalNegativePlaceholder: 'e.g. watermark, signature, blurry, extra fingers',
  includeNegativeToggle: 'Include Negative prompt block',
  randomizeAll: 'Randomize all',
  clearAll: 'Reset all',
  categoriesTitle: 'Style categories',
  categoryProgress: (selectedCount: number, totalCount: number) =>
    `${selectedCount} of ${totalCount} categories configured`,
  categoryBadgeSelected: 'Selected',
  categoryBadgeMultiSelected: (count: number) => `${count} selected`,
  categoryBadgeMultiMode: 'Multi-select (additive)',
  categoryMultiHint:
    'Non-exclusive: combine as many portrait preservation and retouching rules as needed.',
  categoryBadgeCustom: 'Custom note',
  clearCategorySelection: 'Clear selected',
  customTextLabel: 'Additional custom text for this category (optional)',
  customTextPlaceholder:
    'Add extra details, materials, mood, or specific instructions for this category...',
  negativeHelpersTitle: 'Negative prompt examples for this category',
  negativeHelpersHint:
    'Click examples to exclude common artifacts, or add your own negative terms.',
  addAllNegatives: 'Add all',
  clearNegatives: 'Clear',
  styleNegativeLabel: 'Auto-included from selected style:',
  customNegativeLabel: 'Custom negative terms for this category (optional)',
  customNegativePlaceholder: 'e.g. glossy skin, cropped hands, harsh flash...',
  copyNegative: 'Copy negative',
  categoryBadgeNegatives: (count: number) => `${count} neg`,
  previewUnavailable: 'Preview pending',
  selectedPresetLabel: 'Selected preset',
  noPresetSelected: 'No preset selected in this category',
  outputTitle: 'Assembled prompt',
  positiveLabel: 'Positive prompt',
  negativeLabel: 'Negative prompt',
  fullPromptLabel: 'Complete prompt',
  copyPrompt: 'Copy prompt',
  copyPositive: 'Copy positive',
  downloadTxt: 'Download .txt',
  downloadJson: 'Download .json',
  emptyPromptNotice:
    'Enter a base subject, select at least one style preset, or add custom text in any category to build your prompt.',
  characterCount: (chars: number, words: number) => `${chars} chars · ${words} words`,
  segmentSummary: (order: number, name: string) => `${order}. ${name}`,
  prevCategory: 'Previous category',
  nextCategory: 'Next category',
  itemRangeLabel: (start: number, end: number) => `Items ${start}–${end}`,
  zoomPreview: (title: string) => `Enlarge preview for ${title}`,
  closePreview: 'Close preview',
  selectPresetFromModal: 'Select this style',
  selectedPresetFromModal: 'Selected',
  promptFilename: 'image-prompt.txt',
  jsonFilename: 'image-prompt-config.json',
});
