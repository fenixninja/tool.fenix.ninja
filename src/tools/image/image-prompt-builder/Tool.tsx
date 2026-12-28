'use client';

import { ChevronLeft, ChevronRight, RotateCcw, Shuffle, Sparkles, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CopyButton,
  DownloadButton,
  DrawnCheck,
  Notice,
  Pane,
  TextArea,
  TextInput,
  Toggle,
  ToolLayout,
} from '@/ui';
import { cx } from '@/lib/cx';
import type { StylePrompt } from '@/lib/prompt-styles';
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
  type PromptBuilderState,
} from './logic';
import { s } from './strings';

function StylePresetCard({
  prompt,
  selected,
  onSelect,
}: {
  prompt: StylePrompt;
  selected: boolean;
  onSelect: (promptId: string) => void;
}) {
  const [imageMissing, setImageMissing] = useState(false);
  const imageUrl = getPreviewImageUrl(prompt);

  return (
    <button
      type="button"
      onClick={() => onSelect(prompt.id)}
      aria-pressed={selected}
      className={cx(
        'group flex flex-col overflow-hidden rounded-lg border text-left transition-colors',
        selected
          ? 'border-accent bg-accent/8 ring-1 ring-accent'
          : 'border-line bg-surface hover:border-ink-faint/50 hover:bg-sunken/40',
      )}
    >
      <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-line bg-sunken/70">
        {!imageMissing ? (
          <img
            src={imageUrl}
            alt={prompt.title}
            loading="lazy"
            onError={() => setImageMissing(true)}
            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full flex-col justify-between p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-2xs tracking-wider text-ink-faint uppercase">
                {prompt.aspect}
              </span>
              <Badge>{s.previewUnavailable}</Badge>
            </div>
            <p className="text-ink-muted line-clamp-3 font-mono text-xs">{prompt.prompt}</p>
          </div>
        )}
        {selected ? (
          <span className="text-accent-ink absolute top-2 right-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-accent shadow-lift">
            <DrawnCheck />
          </span>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <div className="flex items-start justify-between gap-2">
          <span className="text-sm font-medium text-ink">{prompt.title}</span>
          <span className="shrink-0 font-mono text-2xs text-ink-faint tabular">
            {`#${prompt.order}`}
          </span>
        </div>
        <p className="text-ink-muted text-xs">{prompt.aspect}</p>
        <p className="line-clamp-2 font-mono text-2xs text-ink-faint">{prompt.prompt}</p>
      </div>
    </button>
  );
}

export default function ImagePromptBuilder() {
  const categories = useMemo(() => getSortedCategories(styleDatabase), []);
  const [state, setState] = useState<PromptBuilderState>(() =>
    createInitialBuilderState(styleDatabase),
  );
  const [activeCategoryId, setActiveCategoryId] = useState<string>(
    () => categories[0]?.id ?? 'artistic-style',
  );

  const activeIndex = Math.max(
    0,
    categories.findIndex((cat) => cat.id === activeCategoryId),
  );
  const activeCategory = categories[activeIndex] ?? categories[0];

  const activePrompts = useMemo(
    () => (activeCategory ? getPromptsForCategory(activeCategory.id, styleDatabase) : []),
    [activeCategory],
  );

  const activeSelection = activeCategory ? state.categories[activeCategory.id] : undefined;
  const selectedPreset = activePrompts.find((p) => p.id === activeSelection?.promptId) ?? null;

  const assembled = useMemo(() => buildAssembledPrompt(state, styleDatabase), [state]);
  const configuredCount = useMemo(() => countConfiguredCategories(state, styleDatabase), [state]);

  const exportConfigJson = useMemo(
    () =>
      JSON.stringify(
        {
          baseSubject: state.baseSubject,
          globalNegativePrompt: state.globalNegativePrompt,
          includeNegativeBlock: state.includeNegativeBlock,
          categories: state.categories,
          assembled,
        },
        null,
        2,
      ),
    [state, assembled],
  );

  function selectPreset(categoryId: string, promptId: string) {
    setState((prev) => {
      const current = prev.categories[categoryId] ?? { promptId: null, customText: '' };
      const nextPromptId = current.promptId === promptId ? null : promptId;
      return {
        ...prev,
        categories: {
          ...prev.categories,
          [categoryId]: {
            ...current,
            promptId: nextPromptId,
          },
        },
      };
    });
  }

  function setCategoryCustomText(categoryId: string, customText: string) {
    setState((prev) => {
      const current = prev.categories[categoryId] ?? { promptId: null, customText: '' };
      return {
        ...prev,
        categories: {
          ...prev.categories,
          [categoryId]: {
            ...current,
            customText,
          },
        },
      };
    });
  }

  function clearCategoryPreset(categoryId: string) {
    setState((prev) => {
      const current = prev.categories[categoryId] ?? { promptId: null, customText: '' };
      return {
        ...prev,
        categories: {
          ...prev.categories,
          [categoryId]: {
            ...current,
            promptId: null,
          },
        },
      };
    });
  }

  const hasAnyPromptContent = assembled.fullPrompt.trim().length > 0;
  const wordCount = countWords(assembled.fullPrompt);

  return (
    <ToolLayout>
      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="label-caps">{s.baseSubjectLabel}</span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              icon={<Sparkles aria-hidden="true" />}
              onClick={() =>
                setState((prev) => ({
                  ...prev,
                  baseSubject: styleDatabase.previewDefaults.baseSubject,
                }))
              }
            >
              {s.useExampleSubject}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<Shuffle aria-hidden="true" />}
              onClick={() => setState((prev) => randomizeBuilderSelections(prev, styleDatabase))}
            >
              {s.randomizeAll}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon={<RotateCcw aria-hidden="true" />}
              onClick={() => setState(createInitialBuilderState(styleDatabase))}
            >
              {s.clearAll}
            </Button>
          </div>
        </div>

        <TextArea
          label={s.baseSubjectLabel}
          hideLabel
          value={state.baseSubject}
          onChange={(baseSubject) => setState((prev) => ({ ...prev, baseSubject }))}
          placeholder={s.baseSubjectPlaceholder}
          rows={2}
        />
        <p className="text-xs text-ink-faint">{s.baseSubjectHint}</p>

        <div className="grid grid-cols-1 gap-3 border-t border-line pt-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <TextInput
            label={s.globalNegativeLabel}
            value={state.globalNegativePrompt}
            onChange={(globalNegativePrompt) =>
              setState((prev) => ({ ...prev, globalNegativePrompt }))
            }
            placeholder={s.globalNegativePlaceholder}
          />
          <Toggle
            label={s.includeNegativeToggle}
            checked={state.includeNegativeBlock}
            onChange={(checked) => setState((prev) => ({ ...prev, includeNegativeBlock: checked }))}
          />
        </div>
      </Card>

      <Pane
        title={s.categoriesTitle}
        actions={
          <span className="px-2 font-mono text-2xs text-ink-faint tabular">
            {s.categoryProgress(configuredCount, categories.length)}
          </span>
        }
      >
        <div className="flex flex-col gap-4">
          <div
            role="tablist"
            aria-label={s.categoriesTitle}
            className="flex flex-wrap gap-1.5 border-b border-line pb-3"
          >
            {categories.map((cat) => {
              const sel = state.categories[cat.id];
              const isSelected = Boolean(sel?.promptId);
              const hasCustom = Boolean(sel?.customText && sel.customText.trim().length > 0);
              const isActive = activeCategory?.id === cat.id;

              return (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveCategoryId(cat.id)}
                  className={cx(
                    'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors',
                    isActive
                      ? 'border-accent bg-accent/12 text-ink'
                      : 'text-ink-muted border-line bg-sunken/40 hover:border-ink-faint/50 hover:text-ink',
                  )}
                >
                  <span className="font-mono text-2xs text-ink-faint">{`${cat.order}.`}</span>
                  <span>{cat.name}</span>
                  {isSelected || hasCustom ? (
                    <span
                      className="inline-block h-1.5 w-1.5 rounded-full bg-accent"
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>

          {activeCategory ? (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-base font-semibold text-ink">
                      {s.segmentSummary(activeCategory.order, activeCategory.name)}
                    </h4>
                    <Badge>
                      {s.itemRangeLabel(activeCategory.itemRange[0], activeCategory.itemRange[1])}
                    </Badge>
                    {selectedPreset ? <Badge tone="info">{s.categoryBadgeSelected}</Badge> : null}
                    {activeSelection?.customText?.trim() ? (
                      <Badge tone="ok">{s.categoryBadgeCustom}</Badge>
                    ) : null}
                  </div>
                  <p className="text-ink-muted text-sm">{activeCategory.description}</p>
                </div>

                {selectedPreset ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<X aria-hidden="true" />}
                    onClick={() => clearCategoryPreset(activeCategory.id)}
                  >
                    {s.clearCategorySelection}
                  </Button>
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {activePrompts.map((prompt) => (
                  <StylePresetCard
                    key={prompt.id}
                    prompt={prompt}
                    selected={activeSelection?.promptId === prompt.id}
                    onSelect={(promptId) => selectPreset(activeCategory.id, promptId)}
                  />
                ))}
              </div>

              <div className="rounded-lg border border-line bg-sunken/40 p-3">
                <TextArea
                  label={s.customTextLabel}
                  value={activeSelection?.customText ?? ''}
                  onChange={(customText) => setCategoryCustomText(activeCategory.id, customText)}
                  placeholder={s.customTextPlaceholder}
                  rows={2}
                />
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<ChevronLeft aria-hidden="true" />}
                  disabled={activeIndex <= 0}
                  onClick={() => {
                    const prev = categories[activeIndex - 1];
                    if (prev) setActiveCategoryId(prev.id);
                  }}
                >
                  {s.prevCategory}
                </Button>
                <span className="text-ink-muted font-mono text-xs">
                  {selectedPreset
                    ? `${s.selectedPresetLabel}: ${selectedPreset.title}`
                    : s.noPresetSelected}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<ChevronRight aria-hidden="true" />}
                  disabled={activeIndex >= categories.length - 1}
                  onClick={() => {
                    const next = categories[activeIndex + 1];
                    if (next) setActiveCategoryId(next.id);
                  }}
                >
                  {s.nextCategory}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </Pane>

      <Pane
        title={s.outputTitle}
        actions={
          <div className="flex flex-wrap items-center gap-1">
            <CopyButton
              text={assembled.positivePrompt}
              label={s.copyPositive}
              disabled={!assembled.positivePrompt}
            />
            <CopyButton
              text={assembled.fullPrompt}
              label={s.copyPrompt}
              variant="primary"
              disabled={!hasAnyPromptContent}
            />
            <DownloadButton
              label={s.downloadTxt}
              filename={s.promptFilename}
              type="text/plain;charset=utf-8"
              content={() => assembled.fullPrompt}
              disabled={!hasAnyPromptContent}
            />
            <DownloadButton
              label={s.downloadJson}
              filename={s.jsonFilename}
              type="application/json;charset=utf-8"
              content={() => exportConfigJson}
              disabled={!hasAnyPromptContent}
            />
          </div>
        }
        footer={<span>{s.characterCount(assembled.fullPrompt.length, wordCount)}</span>}
      >
        {!hasAnyPromptContent ? (
          <Notice tone="info">{s.emptyPromptNotice}</Notice>
        ) : (
          <div className="flex flex-col gap-3">
            <TextArea
              label={s.fullPromptLabel}
              value={assembled.fullPrompt}
              readOnly
              rows={5}
              className="font-mono text-xs"
            />
            {assembled.negativePrompt ? (
              <div className="rounded-md border border-line bg-sunken/50 p-2.5">
                <p className="label-caps mb-1">{s.negativeLabel}</p>
                <p className="text-ink-muted font-mono text-xs">{assembled.negativePrompt}</p>
              </div>
            ) : null}
          </div>
        )}
      </Pane>
    </ToolLayout>
  );
}
