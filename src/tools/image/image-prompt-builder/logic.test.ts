import { describe, expect, it } from 'vitest';
import {
  buildAssembledPrompt,
  countConfiguredCategories,
  countWords,
  createInitialBuilderState,
  getPreviewImageUrl,
  getPromptsForCategory,
  getSortedCategories,
  randomizeBuilderSelections,
  styleDatabase,
} from './logic';

describe('image-prompt-builder logic', () => {
  it('loads 8 ordered categories and 10 prompts per category', () => {
    const categories = getSortedCategories(styleDatabase);
    expect(categories).toHaveLength(8);
    expect(categories.map((c) => c.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

    for (const category of categories) {
      const prompts = getPromptsForCategory(category.id, styleDatabase);
      expect(prompts).toHaveLength(10);
      expect(prompts.map((p) => p.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    }
  });

  it('assembles base subject, selected category presets, and per-category customText', () => {
    const state = createInitialBuilderState(styleDatabase);
    state.baseSubject = 'A sleek ceramic coffee mug on a walnut table';
    state.categories['artistic-style'] = {
      promptId: 'cat01-01-oil-impasto',
      customText: 'subtle gold leaf accents',
    };
    state.categories['lighting-atmosphere'] = {
      promptId: null,
      customText: 'soft morning window light',
    };
    state.globalNegativePrompt = 'watermark, blurry';

    const result = buildAssembledPrompt(state, styleDatabase);

    expect(result.positivePrompt).toContain('A sleek ceramic coffee mug on a walnut table');
    expect(result.positivePrompt).toContain('classical oil painting');
    expect(result.positivePrompt).toContain('subtle gold leaf accents');
    expect(result.positivePrompt).toContain('soft morning window light');
    expect(result.negativePrompt).toContain('watermark, blurry');
    expect(result.fullPrompt).toContain('Negative prompt:');
    expect(countConfiguredCategories(state, styleDatabase)).toBe(2);
  });

  it('omits negative prompt block when includeNegativeBlock is false', () => {
    const state = createInitialBuilderState(styleDatabase);
    state.baseSubject = 'A minimalist geometric sculpture';
    state.globalNegativePrompt = 'text, signature';
    state.includeNegativeBlock = false;

    const result = buildAssembledPrompt(state, styleDatabase);
    expect(result.fullPrompt).toBe('A minimalist geometric sculpture');
  });

  it('randomizes one preset per category while preserving existing customText', () => {
    const state = createInitialBuilderState(styleDatabase);
    state.categories['color-tone'] = { promptId: null, customText: 'muted sage green' };

    const randomized = randomizeBuilderSelections(state, styleDatabase, () => 0.5);
    expect(countConfiguredCategories(randomized, styleDatabase)).toBe(8);
    expect(randomized.categories['color-tone']?.customText).toBe('muted sage green');
    expect(randomized.categories['color-tone']?.promptId).toBeTruthy();
    expect(randomized.categories['portrait-editing']?.promptIds?.length).toBe(1);
  });

  it('builds valid preview image URLs and counts words', () => {
    const firstPrompt = getPromptsForCategory('artistic-style', styleDatabase)[0];
    expect(firstPrompt).toBeDefined();
    if (firstPrompt) {
      expect(getPreviewImageUrl(firstPrompt, styleDatabase)).toBe(
        `/previews/prompt-styles/${firstPrompt.previewFilename}`,
      );
    }
    expect(countWords('')).toBe(0);
    expect(countWords('one two  three')).toBe(3);
  });
});
