import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assemblePrompt,
  normalizeClause,
  validateStyleDatabase,
  type StyleCategory,
  type StyleDatabase,
  type StylePrompt,
} from './prompt-styles';

const ROOT = process.cwd();
const STYLES_PATH = path.join(ROOT, 'data', 'prompt-styles', 'styles.json');
const SCHEMA_PATH = path.join(ROOT, 'data', 'prompt-styles', 'styles.schema.json');

function loadRealDatabase(): StyleDatabase {
  return JSON.parse(readFileSync(STYLES_PATH, 'utf8')) as StyleDatabase;
}

function loadSchema(): Record<string, unknown> {
  return JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')) as Record<string, unknown>;
}

function cloneDatabase(db: StyleDatabase): StyleDatabase {
  return structuredClone(db);
}

describe('data/prompt-styles/styles.json & styles.schema.json', () => {
  const database = loadRealDatabase();
  const schema = loadSchema();

  it('passes validateStyleDatabase with zero issues', () => {
    const result = validateStyleDatabase(database);
    expect(result.issues).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('conforms to the structural constraints of styles.schema.json', () => {
    const defs = schema.$defs as Record<string, Record<string, unknown>>;
    const rootProps = schema.properties as Record<string, Record<string, unknown>>;
    const requiredRoot = schema.required as string[];

    for (const key of requiredRoot) {
      expect(database).toHaveProperty(key);
    }

    const allowedRootKeys = new Set(Object.keys(rootProps));
    for (const key of Object.keys(database)) {
      expect(allowedRootKeys.has(key), `unexpected root key "${key}"`).toBe(true);
    }

    const semverRe = new RegExp(rootProps.schemaVersion!.pattern as string);
    expect(semverRe.test(database.schemaVersion)).toBe(true);
    expect(semverRe.test(database.databaseVersion)).toBe(true);
    if (database.$schema !== undefined) {
      expect(database.$schema.length).toBeGreaterThan(0);
    }

    const pdSchema = rootProps.previewDefaults!;
    const pdRequired = pdSchema.required as string[];
    const pdProps = pdSchema.properties as Record<string, Record<string, unknown>>;
    for (const key of pdRequired) {
      expect(database.previewDefaults).toHaveProperty(key);
    }
    for (const key of Object.keys(database.previewDefaults)) {
      expect(Object.keys(pdProps)).toContain(key);
    }
    expect(
      new RegExp(pdProps.baseSubject!.pattern as string).test(database.previewDefaults.baseSubject),
    ).toBe(true);
    expect(
      new RegExp(pdProps.outputDir!.pattern as string).test(database.previewDefaults.outputDir),
    ).toBe(true);
    expect(
      new RegExp(pdProps.publicBasePath!.pattern as string).test(
        database.previewDefaults.publicBasePath,
      ),
    ).toBe(true);
    expect(
      new RegExp(pdProps.imageExtension!.pattern as string).test(
        database.previewDefaults.imageExtension,
      ),
    ).toBe(true);

    const kebabRe = new RegExp(defs.kebabId!.pattern as string);
    const nonEmptyRe = new RegExp(defs.nonEmptyText!.pattern as string);
    const catSchema = defs.styleCategory!;
    const catRequired = catSchema.required as string[];
    const catProps = catSchema.properties as Record<string, Record<string, unknown>>;

    for (const category of database.categories) {
      for (const key of catRequired) {
        expect(category).toHaveProperty(key);
      }
      for (const key of Object.keys(category)) {
        expect(Object.keys(catProps)).toContain(key);
      }
      expect(kebabRe.test(category.id)).toBe(true);
      expect(Number.isInteger(category.order) && category.order >= 1).toBe(true);
      expect(nonEmptyRe.test(category.name)).toBe(true);
      expect(nonEmptyRe.test(category.description)).toBe(true);
      expect(Array.isArray(category.itemRange) && category.itemRange.length === 2).toBe(true);
      expect(Number.isInteger(category.itemRange[0]) && category.itemRange[0] >= 1).toBe(true);
      expect(Number.isInteger(category.itemRange[1]) && category.itemRange[1] >= 1).toBe(true);
      expect(category.allowCustomText).toBe(true);
      expect(['single', 'multiple']).toContain(category.selectionMode);
    }

    const promptSchema = defs.stylePrompt!;
    const promptRequired = promptSchema.required as string[];
    const promptProps = promptSchema.properties as Record<string, Record<string, unknown>>;
    const filenameRe = new RegExp(promptProps.previewFilename!.pattern as string);

    for (const entry of database.prompts) {
      for (const key of promptRequired) {
        expect(entry).toHaveProperty(key);
      }
      for (const key of Object.keys(entry)) {
        expect(Object.keys(promptProps)).toContain(key);
      }
      expect(kebabRe.test(entry.id)).toBe(true);
      expect(kebabRe.test(entry.categoryId)).toBe(true);
      expect(Number.isInteger(entry.order) && entry.order >= 1).toBe(true);
      expect(nonEmptyRe.test(entry.title)).toBe(true);
      expect(nonEmptyRe.test(entry.aspect)).toBe(true);
      expect(nonEmptyRe.test(entry.prompt)).toBe(true);
      if (entry.negativePrompt !== undefined) {
        expect(nonEmptyRe.test(entry.negativePrompt)).toBe(true);
      }
      expect(entry.coveredItems.length).toBeGreaterThanOrEqual(1);
      expect(new Set(entry.coveredItems).size).toBe(entry.coveredItems.length);
      expect(entry.tags.length).toBeGreaterThanOrEqual(1);
      expect(new Set(entry.tags).size).toBe(entry.tags.length);
      for (const tag of entry.tags) {
        expect(kebabRe.test(tag)).toBe(true);
      }
      expect(filenameRe.test(entry.previewFilename)).toBe(true);
    }
  });

  it('contains 8 ordered categories with 10 unique prompts each (80 total)', () => {
    expect(database.categories).toHaveLength(8);
    expect(database.prompts).toHaveLength(80);

    const expectedCategories: Array<{
      id: string;
      order: number;
      itemRange: [number, number];
    }> = [
      { id: 'artistic-style', order: 1, itemRange: [1, 10] },
      { id: 'lighting-atmosphere', order: 2, itemRange: [11, 18] },
      { id: 'color-tone', order: 3, itemRange: [19, 24] },
      { id: 'camera-composition', order: 4, itemRange: [25, 34] },
      { id: 'subject-details', order: 5, itemRange: [35, 42] },
      { id: 'environment-background', order: 6, itemRange: [43, 46] },
      { id: 'quality-output', order: 7, itemRange: [47, 50] },
      { id: 'portrait-editing', order: 8, itemRange: [51, 60] },
    ];

    expect(
      database.categories.map((c) => ({ id: c.id, order: c.order, itemRange: c.itemRange })),
    ).toEqual(expectedCategories);

    const seenIds = new Set<string>();
    const seenPrompts = new Set<string>();
    const seenFilenames = new Set<string>();

    for (const category of database.categories) {
      const catPrompts = database.prompts.filter((p) => p.categoryId === category.id);
      expect(catPrompts, `category ${category.id} prompt count`).toHaveLength(10);

      const orders = catPrompts.map((p) => p.order).sort((a, b) => a - b);
      expect(orders).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

      const titles = new Set(catPrompts.map((p) => p.title.trim().toLowerCase()));
      expect(titles.size).toBe(10);

      for (const entry of catPrompts) {
        expect(seenIds.has(entry.id)).toBe(false);
        seenIds.add(entry.id);

        const normalized = normalizeClause(entry.prompt).toLowerCase();
        expect(normalized.length).toBeGreaterThan(10);
        expect(seenPrompts.has(normalized)).toBe(false);
        seenPrompts.add(normalized);

        expect(entry.previewFilename).toBe(
          `${entry.id}.${database.previewDefaults.imageExtension}`,
        );
        expect(seenFilenames.has(entry.previewFilename)).toBe(false);
        seenFilenames.add(entry.previewFilename);
      }
    }
  });

  it('covers 100% of R1 items 1..50 across the 7 categories with zero cross-category overlap', () => {
    const itemOwners = new Map<number, string>();
    const categoryById = new Map<string, StyleCategory>(database.categories.map((c) => [c.id, c]));

    for (const entry of database.prompts) {
      const category = categoryById.get(entry.categoryId);
      expect(category).toBeDefined();
      const [minItem, maxItem] = category!.itemRange;

      for (const item of entry.coveredItems) {
        expect(item).toBeGreaterThanOrEqual(minItem);
        expect(item).toBeLessThanOrEqual(maxItem);
        const existingOwner = itemOwners.get(item);
        if (existingOwner) {
          expect(existingOwner).toBe(entry.categoryId);
        } else {
          itemOwners.set(item, entry.categoryId);
        }
      }
    }

    const allCovered = Array.from(itemOwners.keys()).sort((a, b) => a - b);
    expect(allCovered).toEqual(Array.from({ length: 60 }, (_, idx) => idx + 1));
  });

  it('ensures all 70 prompts are modular English image-generator-safe clauses with negativePrompt on item 49', () => {
    const forbiddenMetaPatterns = [
      /\boutput as json\b/i,
      /\breturn json\b/i,
      /\bsystem prompt\b/i,
      /\byou are an?\b/i,
      /\brespond in\b/i,
      /\bmarkdown\b/i,
    ];
    const weightSyntaxRe = /\([^():]+:\d+(?:\.\d+)?\)|\[[^[\]:]+:\d+(?:\.\d+)?\]/;

    const item49Prompts = database.prompts.filter((p) => p.coveredItems.includes(49));
    expect(item49Prompts.length).toBeGreaterThanOrEqual(1);

    for (const entry of database.prompts) {
      // English printable ASCII punctuation/letters/digits
      expect(/^[\x20-\x7E]+$/.test(entry.prompt), `non-ASCII in ${entry.id}`).toBe(true);
      expect(weightSyntaxRe.test(entry.prompt), `weight syntax in ${entry.id}`).toBe(false);
      for (const pattern of forbiddenMetaPatterns) {
        expect(pattern.test(entry.prompt), `meta instruction in ${entry.id}`).toBe(false);
      }

      if (entry.coveredItems.includes(49)) {
        expect(typeof entry.negativePrompt).toBe('string');
        expect(entry.negativePrompt!.trim().length).toBeGreaterThan(0);
      }
    }
  });
});

describe('normalizeClause', () => {
  it('handles nullish, multiline whitespace, and leading/trailing punctuation', () => {
    expect(normalizeClause(undefined)).toBe('');
    expect(normalizeClause(null)).toBe('');
    expect(normalizeClause('  ,;  soft   warm\n\tlight ; , ')).toBe('soft warm light');
  });
});

describe('assemblePrompt (R2 deterministic composition)', () => {
  const database = loadRealDatabase();

  it('assembles one selected prompt per category + customText in every category in category.order', () => {
    const selections: Record<string, { promptId: string; customText: string }> = {};
    for (const category of database.categories) {
      const firstPrompt = database.prompts.find(
        (p) => p.categoryId === category.id && p.order === 1,
      )!;
      selections[category.id] = {
        promptId: firstPrompt.id,
        customText: `custom note for ${category.id}`,
      };
    }

    const result = assemblePrompt(database, {
      baseSubject: '  A brass astrolabe on a velvet cloth , ',
      categories: selections,
      globalNegativePrompt: 'low quality, extra fingers',
    });

    expect(result.segments).toHaveLength(8);
    expect(result.segments.map((s) => s.categoryOrder)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

    const expectedPositiveParts = ['A brass astrolabe on a velvet cloth'];
    for (const category of [...database.categories].sort((a, b) => a.order - b.order)) {
      const firstPrompt = database.prompts.find(
        (p) => p.categoryId === category.id && p.order === 1,
      )!;
      expectedPositiveParts.push(
        `${normalizeClause(firstPrompt.prompt)}, custom note for ${category.id}`,
      );
    }

    expect(result.positivePrompt).toBe(expectedPositiveParts.join(', '));
    expect(result.negativePrompt).toContain('low quality, extra fingers');
    expect(result.fullPrompt).toBe(
      `${result.positivePrompt}\nNegative prompt: ${result.negativePrompt}`,
    );
  });

  it('combines multiple non-exclusive presets in portrait-editing category', () => {
    const result = assemblePrompt(database, {
      baseSubject: 'Portrait of a 55-year-old architect',
      categories: {
        'portrait-editing': {
          promptIds: [
            'cat08-01-preserve-exact-facial-features',
            'cat08-03-soften-deep-wrinkles',
            'cat08-04-remove-gray-hair',
          ],
          customText: 'keep natural warm eye crinkles',
        },
      },
    });

    expect(result.positivePrompt).toContain('strictly preserve the subject');
    expect(result.positivePrompt).toContain('gently reduce deep forehead and under-eye wrinkles');
    expect(result.positivePrompt).toContain('remove gray and silver hair strands');
    expect(result.positivePrompt).toContain('keep natural warm eye crinkles');
    expect(result.negativePrompt).toContain('altered facial structure');
    expect(result.negativePrompt).toContain('gray roots');
  });

  it('aggregates and deduplicates per-category selectedNegatives, customNegativeText, style negativePrompt, and globalNegativePrompt', () => {
    const result = assemblePrompt(database, {
      baseSubject: 'A ceramic teapot',
      categories: {
        'artistic-style': {
          promptId: 'cat01-01-oil-impasto',
          selectedNegatives: ['plastic 3D CGI', 'digital airbrush'],
          customNegativeText: 'neon border',
        },
        'subject-details': {
          selectedNegatives: ['extra fingers', 'EXTRA FINGERS'],
        },
      },
      globalNegativePrompt: 'watermark, neon border',
    });

    expect(result.negativePrompt).toBe(
      'digital airbrush, plastic 3D render, smooth CGI, plastic 3D CGI, neon border, extra fingers, watermark',
    );
  });

  it('supports partial selections, custom-text-only categories, omitted categories, and whitespace promptId', () => {
    const result = assemblePrompt(database, {
      baseSubject: 'A ceramic teapot',
      categories: {
        'artistic-style': { promptId: 'cat01-01-oil-impasto', customText: '   ' },
        'lighting-atmosphere': { promptId: '   ', customText: 'late afternoon window glow' },
        'color-tone': { promptId: null, customText: null },
        'quality-output': { promptId: 'cat07-05-clean-artifact-free-guard' },
      },
    });

    const cat01 = database.prompts.find((p) => p.id === 'cat01-01-oil-impasto')!;
    const cat07 = database.prompts.find((p) => p.id === 'cat07-05-clean-artifact-free-guard')!;

    expect(result.positivePrompt).toBe(
      `A ceramic teapot, ${cat01.prompt}, late afternoon window glow, ${cat07.prompt}`,
    );
    expect(result.negativePrompt).toBe(`${cat01.negativePrompt}, ${cat07.negativePrompt}`);
    expect(result.segments.find((s) => s.categoryId === 'lighting-atmosphere')).toEqual({
      categoryId: 'lighting-atmosphere',
      categoryOrder: 2,
      promptId: null,
      promptText: null,
      customText: 'late afternoon window glow',
      combinedText: 'late afternoon window glow',
      negativeText: null,
    });
    expect(
      result.segments.find((s) => s.categoryId === 'camera-composition')?.combinedText,
    ).toBeNull();
  });

  it('handles empty baseSubject, includeNegativeBlock=false, and case-insensitive negative deduplication', () => {
    const dbWithNeg = cloneDatabase(database);
    const lightingPrompt = dbWithNeg.prompts.find(
      (p) => p.id === 'cat02-01-natural-window-daylight',
    )!;
    lightingPrompt.negativePrompt = 'Lens Flare, BLURRY, harsh glare';

    const result = assemblePrompt(
      dbWithNeg,
      {
        baseSubject: '   ',
        categories: {
          'lighting-atmosphere': { promptId: 'cat02-01-natural-window-daylight' },
          'quality-output': { promptId: 'cat07-05-clean-artifact-free-guard' },
        },
        globalNegativePrompt: 'blurry, JPEG compression artifacts, watermark',
      },
      { includeNegativeBlock: false },
    );

    expect(result.positivePrompt.startsWith(lightingPrompt.prompt)).toBe(true);
    expect(result.negativePrompt).toBe(
      'Lens Flare, BLURRY, harsh glare, low resolution, jpeg compression artifacts, chromatic noise, oversharpened halos, plastic skin, watermark',
    );
    expect(result.fullPrompt).toBe(result.positivePrompt);
  });

  it('enforces strict vs non-strict validation for unknown categories and mismatched promptIds', () => {
    expect(() =>
      assemblePrompt(database, {
        categories: {
          'nonexistent-category': { promptId: 'cat01-01-oil-impasto' },
        },
      }),
    ).toThrow(/Unknown category id/);

    expect(() =>
      assemblePrompt(database, {
        categories: {
          'artistic-style': { promptId: 'cat01-does-not-exist' },
        },
      }),
    ).toThrow(/Unknown prompt id/);

    expect(() =>
      assemblePrompt(database, {
        categories: {
          'artistic-style': { promptId: 'cat02-01-natural-window-daylight' },
        },
      }),
    ).toThrow(/belongs to category/);

    const nonStrict = assemblePrompt(
      database,
      {
        baseSubject: 'Watchmaker',
        categories: {
          'nonexistent-category': { promptId: 'cat01-01-oil-impasto', customText: 'ignored' },
          'artistic-style': {
            promptId: 'cat02-01-natural-window-daylight',
            customText: 'textured brushwork',
          },
        },
      },
      { strict: false },
    );

    expect(nonStrict.positivePrompt).toBe('Watchmaker, textured brushwork');
    expect(nonStrict.segments.find((s) => s.categoryId === 'artistic-style')?.promptId).toBeNull();
  });

  it('ignores inherited prototype properties and rejects __proto__/constructor keys in strict mode', () => {
    const protoCategories = JSON.parse('{"__proto__":{"promptId":"cat01-01-oil-impasto"}}') as
      Record<string, { promptId: string }> | undefined;
    expect(() => assemblePrompt(database, { categories: protoCategories! })).toThrow(
      /Unknown category id "__proto__"/,
    );
    expect(() =>
      assemblePrompt(database, {
        categories: { constructor: { promptId: 'cat01-01-oil-impasto' } },
      }),
    ).toThrow(/Unknown category id "constructor"/);

    const inherited = Object.create({
      'artistic-style': { customText: 'inherited-prototype-leak' },
    }) as Record<string, { customText?: string }>;
    const nonStrict = assemblePrompt(
      database,
      {
        baseSubject: 'Watchmaker',
        categories: inherited,
      },
      { strict: false },
    );
    expect(nonStrict.positivePrompt).toBe('Watchmaker');
    expect(
      nonStrict.segments.find((s) => s.categoryId === 'artistic-style')?.customText,
    ).toBeNull();
  });

  it('supports adding an extra category dynamically sorted by category.order without code changes', () => {
    const extendedDb = cloneDatabase(database);
    const ninthCategory: StyleCategory = {
      id: 'narrative-genre',
      order: 9,
      name: 'Narrative Genre',
      description: 'Controls story mood and thematic genre cues.',
      itemRange: [61, 62],
      allowCustomText: true,
      selectionMode: 'single',
    };
    const ninthPrompt: StylePrompt = {
      id: 'cat09-01-horological-mystery',
      categoryId: 'narrative-genre',
      order: 1,
      title: 'Horological Mystery Mood',
      aspect: 'Genre mood',
      coveredItems: [61, 62],
      prompt: 'quiet suspenseful horological mystery atmosphere',
      negativePrompt: 'slapstick, cartoon comedy',
      tags: ['mystery', 'genre'],
      previewFilename: 'cat09-01-horological-mystery.png',
    };

    // Place category 9 at the front of the array to confirm sorting uses category.order, not array index.
    extendedDb.categories.unshift(ninthCategory);
    extendedDb.prompts.push(ninthPrompt);

    expect(validateStyleDatabase(extendedDb).valid).toBe(true);

    const assembled = assemblePrompt(extendedDb, {
      baseSubject: 'Pocket watch',
      categories: {
        'artistic-style': { promptId: 'cat01-01-oil-impasto' },
        'narrative-genre': {
          promptId: 'cat09-01-horological-mystery',
          customText: 'subtle intrigue',
        },
      },
    });

    expect(assembled.segments).toHaveLength(9);
    expect(assembled.segments[8]?.categoryId).toBe('narrative-genre');
    expect(
      assembled.positivePrompt.endsWith(
        'quiet suspenseful horological mystery atmosphere, subtle intrigue',
      ),
    ).toBe(true);
    expect(assembled.negativePrompt).toContain('slapstick, cartoon comedy');
  });
});

describe('validateStyleDatabase error detection', () => {
  const baseDb = loadRealDatabase();

  it('rejects non-object roots and invalid semver/previewDefaults', () => {
    expect(validateStyleDatabase(null).issues[0]?.code).toBe('INVALID_ROOT');
    const badMeta = cloneDatabase(baseDb);
    badMeta.schemaVersion = '1.0';
    badMeta.previewDefaults.imageExtension = '.png';
    const res = validateStyleDatabase(badMeta);
    expect(res.valid).toBe(false);
    expect(res.issues.map((i) => i.code)).toContain('INVALID_SCHEMA_VERSION');
    expect(res.issues.map((i) => i.code)).toContain('INVALID_PREVIEW_DEFAULTS');
  });

  it('detects duplicate category IDs, duplicate category orders, and invalid itemRange', () => {
    const db = cloneDatabase(baseDb);
    db.categories[1]!.id = db.categories[0]!.id;
    db.categories[2]!.order = db.categories[0]!.order;
    db.categories[3]!.itemRange = [34, 25];

    const res = validateStyleDatabase(db);
    expect(res.valid).toBe(false);
    const codes = new Set(res.issues.map((i) => i.code));
    expect(codes.has('DUPLICATE_CATEGORY_ID')).toBe(true);
    expect(codes.has('DUPLICATE_CATEGORY_ORDER')).toBe(true);
    expect(codes.has('INVALID_ITEM_RANGE')).toBe(true);
  });

  it('detects duplicate prompt IDs, duplicate prompt orders, duplicate titles, and unknown category refs', () => {
    const db = cloneDatabase(baseDb);
    db.prompts[1]!.id = db.prompts[0]!.id;
    db.prompts[2]!.order = db.prompts[0]!.order;
    db.prompts[3]!.title = db.prompts[0]!.title;
    db.prompts[4]!.categoryId = 'does-not-exist';

    const res = validateStyleDatabase(db);
    expect(res.valid).toBe(false);
    const codes = new Set(res.issues.map((i) => i.code));
    expect(codes.has('DUPLICATE_PROMPT_ID')).toBe(true);
    expect(codes.has('DUPLICATE_PROMPT_ORDER')).toBe(true);
    expect(codes.has('INVALID_PROMPT')).toBe(true);
    expect(codes.has('UNKNOWN_CATEGORY_REF')).toBe(true);
  });

  it('detects out-of-range coveredItems and uncovered category range items', () => {
    const db = cloneDatabase(baseDb);
    // Replace item 10 coverage in cat01 with out-of-range item 99
    const cat01Prompt10 = db.prompts.find((p) => p.id === 'cat01-10-woodblock-brass-relief')!;
    cat01Prompt10.coveredItems = [99];

    const res = validateStyleDatabase(db);
    expect(res.valid).toBe(false);
    const codes = new Set(res.issues.map((i) => i.code));
    expect(codes.has('ITEM_OUT_OF_RANGE')).toBe(true);
    expect(codes.has('UNCOVERED_RANGE_ITEM')).toBe(true);
  });

  it('detects unsafe, mismatched, and duplicate previewFilename values', () => {
    const db = cloneDatabase(baseDb);
    db.prompts[0]!.previewFilename = '../escape.png';
    db.prompts[1]!.previewFilename = 'wrong-name.png';
    db.prompts[3]!.previewFilename = db.prompts[2]!.previewFilename;

    const res = validateStyleDatabase(db);
    expect(res.valid).toBe(false);
    const codes = new Set(res.issues.map((i) => i.code));
    expect(codes.has('INVALID_PREVIEW_FILENAME')).toBe(true);
    expect(codes.has('DUPLICATE_PREVIEW_FILENAME')).toBe(true);
  });
});
