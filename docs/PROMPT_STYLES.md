# Modular Image Style-Prompt Database & Composition Guide

This document describes the canonical modular style-prompt database, its JSON Schema contract, the per-category composition model, expansion procedures, and preview image generation workflow.

## 1. File Architecture

| File                                    | Purpose                                                                                                                                                              |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data/prompt-styles/styles.json`        | Canonical 7-category × 10-prompt database (70 English modular style-control prompts covering checklist items `1–50`).                                                |
| `data/prompt-styles/styles.schema.json` | JSON Schema (Draft 2020-12) enforcing structural invariants, regex constraints, and extensibility.                                                                   |
| `src/lib/prompt-styles.ts`              | Pure TypeScript types, structural validator (`validateStyleDatabase`), clause normalizer (`normalizeClause`), and deterministic prompt assembler (`assemblePrompt`). |
| `scripts/generate-style-previews.mjs`   | CLI script resolving all 70 prompts against a shared base subject for dry-run validation and live image generation via environment-configured providers.             |
| `public/previews/prompt-styles/`        | Default output directory storing 1:1 preview images named `<id>.png`.                                                                                                |

---

## 2. Database Schema Reference (`styles.schema.json`)

### 2.1 Top-Level Fields

| Field             | Type              | Required | Description                                                                                                                 |
| ----------------- | ----------------- | -------- | --------------------------------------------------------------------------------------------------------------------------- |
| `$schema`         | `string`          | Optional | Relative link to `./styles.schema.json`.                                                                                    |
| `schemaVersion`   | `string` (semver) | Yes      | Schema contract version (`1.0.0`). Major bumps indicate breaking field changes; minor bumps add backward-compatible fields. |
| `databaseVersion` | `string` (semver) | Yes      | Curated content version (`1.0.0`). Minor bumps add categories or prompts; patch bumps refine existing prompt wording.       |
| `previewDefaults` | `PreviewDefaults` | Yes      | Shared subject and path defaults used for visual comparison preview generation.                                             |
| `categories`      | `StyleCategory[]` | Yes      | Non-empty ordered list of style categories (`order: 1..N`).                                                                 |
| `prompts`         | `StylePrompt[]`   | Yes      | Non-empty list of modular style-control prompts mapped to `categories`.                                                     |

### 2.2 `previewDefaults` Fields

| Field            | Constraint              | Description                                                                                                                |
| ---------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `baseSubject`    | Non-empty string (`\S`) | Neutral shared scene prepended to each style prompt when generating preview images so styles can be compared side by side. |
| `outputDir`      | Non-empty path string   | Workspace-relative target directory for generated preview images (`public/previews/prompt-styles`).                        |
| `publicBasePath` | `^/[a-z0-9/_-]+$`       | Public URL prefix used by future UI consumers (`/previews/prompt-styles`).                                                 |
| `imageExtension` | `^[a-z0-9]+$`           | Default file extension without leading dot (`png`).                                                                        |

### 2.3 `categories[]` Fields

| Field             | Constraint                               | Description                                                                     |
| ----------------- | ---------------------------------------- | ------------------------------------------------------------------------------- |
| `id`              | `^[a-z0-9]+(?:-[a-z0-9]+)*$`             | Globally unique kebab-case identifier.                                          |
| `order`           | Integer `>= 1`, unique                   | Deterministic assembly order when building the final prompt.                    |
| `name`            | Non-empty string                         | Concise English display name for the category.                                  |
| `description`     | Non-empty string                         | Purpose and scope of the stylistic dimension controlled by the category.        |
| `itemRange`       | `[minItem, maxItem]` (`1 <= min <= max`) | Checklist item range covered by this category with zero cross-category overlap. |
| `allowCustomText` | `true` (const)                           | Enables optional per-category custom user text in the composition model.        |
| `selectionMode`   | `"single"` (const)                       | At most one preset prompt may be active per category at a time.                 |

#### Core 7 Categories & Item `1–50` Coverage

| Order | `id`                     | `name`                                       | `itemRange` | Prompts |
| ----- | ------------------------ | -------------------------------------------- | ----------- | ------- |
| 1     | `artistic-style`         | Artistic Style and Medium                    | `[1, 10]`   | 10      |
| 2     | `lighting-atmosphere`    | Lighting and Atmosphere                      | `[11, 18]`  | 10      |
| 3     | `color-tone`             | Color and Tone                               | `[19, 24]`  | 10      |
| 4     | `camera-composition`     | Camera, Lens, and Composition                | `[25, 34]`  | 10      |
| 5     | `subject-details`        | Subject, Characters, and Details             | `[35, 42]`  | 10      |
| 6     | `environment-background` | Environment and Background                   | `[43, 46]`  | 10      |
| 7     | `quality-output`         | Quality, Post-Processing, and Output Control | `[47, 50]`  | 10      |

### 2.4 `prompts[]` Fields

| Field             | Constraint                                                                      | Description                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `id`              | `^[a-z0-9]+(?:-[a-z0-9]+)*$`, globally unique                                   | Unique prompt ID (conventionally `cat<order>-<slot>-<slug>`, e.g. `cat01-01-oil-impasto`).                                         |
| `categoryId`      | Must exist in `categories[].id`                                                 | Owning category identifier.                                                                                                        |
| `order`           | Integer `>= 1`, unique within `categoryId`                                      | Display order within the category.                                                                                                 |
| `title`           | Non-empty string, unique within `categoryId`                                    | Short human-readable label for selectors.                                                                                          |
| `aspect`          | Non-empty string                                                                | Specific checklist subtopic controlled by this entry.                                                                              |
| `coveredItems`    | Non-empty unique integers within parent `itemRange`                             | Checklist items covered by this prompt. Across each category, the union of `coveredItems` must cover every integer in `itemRange`. |
| `prompt`          | Non-empty modular English phrase                                                | Positive style-control clause safe for direct use in image generation models.                                                      |
| `negativePrompt`  | Optional non-empty string                                                       | Avoidance terms appended to the assembled negative prompt block (mandatory on item `49` restriction entries).                      |
| `tags`            | Non-empty unique `kebab-case` strings                                           | Search and filter keywords.                                                                                                        |
| `previewFilename` | `^[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+$`, unique, equals `<id>.<imageExtension>` | Relative filename inside `previewDefaults.outputDir` (no path traversal or directories).                                           |

### 2.5 Modularity & Image-Generator Safety Rules

1. **Modular phrasing**: Prompts must describe stylistic, lighting, tonal, optical, environmental, or quality controls—never unrelated concrete subjects (such as specific people, animals, or props unrelated to the style control) so every preset composes cleanly with any user `baseSubject`.
2. **Image-generator-safe directives**: Never include LLM meta-instructions (e.g. `"output as JSON"`) or raw weighting syntax (e.g. `(token:1.3)`).
3. **Restrictions (`item 49`)**: Pair a concise positive stylistic anchor in `prompt` (e.g. `"clean unobstructed edges, crisp technical clarity"`) with an explicit comma-separated avoidance list in `negativePrompt`.
4. **Output presentation (`item 50`)**: Express presentation directives as visual framing cues image generators understand (such as gallery mat border framing, full-bleed theatrical master still, or darkroom proof plate).

---

## 3. Per-Category Composition Model & Algorithm (`src/lib/prompt-styles.ts`)

The composition model lets a caller combine:

1. An optional `baseSubject` (the user's core scene or subject).
2. For each category in `categories[]` (iterated deterministically by ascending `category.order`):
   - At most one selected preset (`promptId`), and/or
   - Optional category-scoped free text (`customText`).
3. An optional `globalNegativePrompt`.

### 3.1 `normalizeClause(raw)`

Before joining segments:

- `null` and `undefined` normalize to `""`.
- Leading/trailing whitespace is trimmed.
- Internal whitespace runs and newlines (`/\s+/g`) collapse to a single space.
- Redundant leading or trailing commas and semicolons (`/^[,;\s]+|[,;\s]+$/g`) are stripped.

### 3.2 `assemblePrompt(database, input, options)`

1. **Strict key validation** (when `options.strict !== false`, the default):
   - Every key in `input.categories` must match an existing `category.id` in `database.categories`.
   - Every non-empty trimmed `promptId` must exist in `database.prompts` and belong to that exact `categoryId` (empty/whitespace-only `promptId` counts as unselected).
   - Violations throw `Error`.
2. **Subject prefix**: Normalized `input.baseSubject` becomes the first positive clause if non-empty.
3. **Ordered per-category assembly**:
   - Categories are sorted ascending by `category.order` (without mutating `database.categories`).
   - For each category, `promptText = normalizeClause(prompt?.prompt)` and `customText = normalizeClause(selection?.customText)`:
     - Both present → `"<promptText>, <customText>"`
     - Only `promptText` → `"<promptText>"`
     - Only `customText` → `"<customText>"`
     - Neither → omitted from positive output (`combinedText: null`)
   - Category negative text `normalizeClause(prompt?.negativePrompt)` is collected if non-empty.
4. **Positive prompt join**: `[baseSubject, ...categoryCombinedTexts].filter(Boolean).join(', ')`.
5. **Negative prompt deduplication**: Category `negativeText` entries (in category order) plus normalized `globalNegativePrompt` are split on `,`, normalized per clause, deduplicated case-insensitively while preserving first-seen casing and order, and joined with `', '`.
6. **Final `fullPrompt`**:
   - If `options.includeNegativeBlock !== false` and `negativePrompt` is non-empty:
     `<positivePrompt>\nNegative prompt: <negativePrompt>`
   - Otherwise: `<positivePrompt>`.

### 3.3 Usage Example

```ts
import database from '../data/prompt-styles/styles.json';
import { assemblePrompt, type StyleDatabase } from '@/lib/prompt-styles';

const result = assemblePrompt(database as StyleDatabase, {
  baseSubject: 'An astronomical brass astrolabe resting on velvet',
  categories: {
    'artistic-style': {
      promptId: 'cat01-05-medium-format-film',
      customText: 'subtle warm brass specular bloom',
    },
    'lighting-atmosphere': {
      customText: 'soft north-facing studio window light',
    },
    'quality-output': {
      promptId: 'cat07-05-clean-artifact-free-guard',
    },
  },
  globalNegativePrompt: 'text, watermark',
});
```

---

## 4. Expanding the Database

### 4.1 Adding a New Prompt to an Existing Category

1. Choose the target `categoryId` in `data/prompt-styles/styles.json`.
2. Append a new entry to `prompts[]` with:
   - Globally unique kebab-case `id` (for example `cat01-11-watercolor-wash`).
   - Matching `categoryId`.
   - Next sequential `order` within that category (for example `11`).
   - Unique `title` within that category.
   - Non-empty `coveredItems` whose integers lie inside the parent category's `itemRange` (or widen `itemRange` if adding new checklist items without overlapping other categories).
   - Modular, image-generator-safe `prompt` (and `negativePrompt` if applicable).
   - `previewFilename` set to `"<id>.<previewDefaults.imageExtension>"`.
3. Bump `databaseVersion` minor (e.g. `1.0.0` → `1.1.0`).
4. Run validation and tests:
   ```bash
   pnpm lint
   NODE_OPTIONS="--max-old-space-size=6144" pnpm typecheck
   pnpm vitest run src/lib/prompt-styles.test.ts scripts/generate-style-previews.test.mjs
   node scripts/generate-style-previews.mjs --dry-run
   ```

### 4.2 Adding a New Category

1. Append a new category object to `categories[]` with:
   - Unique kebab-case `id` (e.g. `material-surface`).
   - Next sequential `order` (e.g. `8`).
   - Disjoint `itemRange` (e.g. `[51, 55]`) so no item numbers overlap existing categories.
   - `allowCustomText: true` and `selectionMode: "single"`.
2. Add prompt entries for the new `categoryId` whose `coveredItems` collectively cover every integer in the new category's `itemRange`.
3. Bump `databaseVersion` minor. Because `assemblePrompt` and `validateStyleDatabase` read `categories[]` and sort by `category.order` dynamically, no code changes in `src/lib/prompt-styles.ts` are required.

---

## 5. Preview Image Generation Script (`scripts/generate-style-previews.mjs`)

The preview script pairs each prompt in `data/prompt-styles/styles.json` with `previewDefaults.baseSubject` (or `--base-subject` / `IMAGE_PREVIEW_BASE_SUBJECT`) so all 70 styles render the exact same scene for visual comparison.

### 5.1 CLI Modes

```bash
# Validate all 70 prompts and 1:1 preview file mappings without network calls or API keys
node scripts/generate-style-previews.mjs --dry-run

# Machine-readable dry-run JSON summary
node scripts/generate-style-previews.mjs --dry-run --json

# Generate previews via configured provider (exits 0 with setup notice if no API keys are set)
pnpm prompt-styles:previews

# Target specific prompt IDs or overwrite existing PNGs
node scripts/generate-style-previews.mjs --only cat01-01-oil-impasto,cat02-01-natural-window-daylight --force
```

### 5.2 Environment Variables

Credentials and provider settings are read exclusively from environment variables (never hardcoded):

- `IMAGE_PROVIDER`: Optional explicit provider (`openai`, `gemini`, `stability`, `custom`). Auto-detected from present API key when omitted.
- `OPENAI_API_KEY` (`OPENAI_IMAGE_MODEL`, `OPENAI_BASE_URL`)
- `GEMINI_API_KEY` or `GOOGLE_API_KEY` (`GEMINI_IMAGE_MODEL`, `GEMINI_BASE_URL`)
- `STABILITY_API_KEY` (`STABILITY_BASE_URL`)
- `IMAGE_GEN_API_KEY` + `IMAGE_GEN_ENDPOINT` (`IMAGE_GEN_MODEL`)
- `IMAGE_PREVIEW_OUTPUT_DIR`, `IMAGE_PREVIEW_BASE_SUBJECT`, `IMAGE_PREVIEW_SIZE`, `IMAGE_PREVIEW_CONCURRENCY`, `IMAGE_PREVIEW_DELAY_MS`, `IMAGE_PREVIEW_MAX_RETRIES`, `IMAGE_PREVIEW_SKIP_EXISTING`
