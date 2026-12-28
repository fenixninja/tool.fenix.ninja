'use client';

import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  RotateCcw,
  Shuffle,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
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
  getStyleNegativeClauses,
  randomizeBuilderSelections,
  styleDatabase,
  type PromptBuilderState,
} from './logic';
import { s } from './strings';

function StylePresetCard({
  prompt,
  selected,
  onSelect,
  onInspect,
}: {
  prompt: StylePrompt;
  selected: boolean;
  onSelect: (promptId: string) => void;
  onInspect: (prompt: StylePrompt) => void;
}) {
  const [imageMissing, setImageMissing] = useState(false);
  const imageUrl = getPreviewImageUrl(prompt);

  return (
    <div
      className={cx(
        'group relative flex flex-col overflow-hidden rounded-lg border text-left transition-colors',
        selected
          ? 'border-accent bg-accent/8 ring-1 ring-accent'
          : 'border-line bg-surface hover:border-ink-faint/50 hover:bg-sunken/40',
      )}
    >
      <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-line bg-sunken/70">
        {!imageMissing ? (
          <>
            <button
              type="button"
              onClick={() => onSelect(prompt.id)}
              aria-pressed={selected}
              aria-label={prompt.title}
              className="block h-full w-full cursor-pointer"
            >
              <img
                src={imageUrl}
                alt={prompt.title}
                loading="lazy"
                onError={() => setImageMissing(true)}
                className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
              />
            </button>
            <button
              type="button"
              onClick={() => onInspect(prompt)}
              aria-label={s.zoomPreview(prompt.title)}
              title={s.zoomPreview(prompt.title)}
              className="absolute top-2 left-2 inline-flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface/85 text-ink shadow-lift backdrop-blur-sm transition-colors hover:bg-surface"
            >
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => onSelect(prompt.id)}
            aria-pressed={selected}
            className="flex h-full w-full cursor-pointer flex-col justify-between p-3 text-left"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-2xs tracking-wider text-ink-faint uppercase">
                {prompt.aspect}
              </span>
              <Badge>{s.previewUnavailable}</Badge>
            </div>
            <p className="text-ink-muted line-clamp-3 font-mono text-xs">{prompt.prompt}</p>
          </button>
        )}
        {selected ? (
          <span className="text-accent-ink pointer-events-none absolute top-2 right-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-accent shadow-lift">
            <DrawnCheck />
          </span>
        ) : null}
      </div>

      <button
        type="button"
        onClick={() => onSelect(prompt.id)}
        aria-pressed={selected}
        className="flex flex-1 cursor-pointer flex-col gap-1.5 p-3 text-left"
      >
        <div className="flex items-start justify-between gap-2">
          <span className="text-sm font-medium text-ink">{prompt.title}</span>
          <span className="shrink-0 font-mono text-2xs text-ink-faint tabular">
            {`#${prompt.order}`}
          </span>
        </div>
        <p className="text-ink-muted text-xs">{prompt.aspect}</p>
        <p className="line-clamp-2 font-mono text-2xs text-ink-faint">{prompt.prompt}</p>
      </button>
    </div>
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
  const [inspectedPrompt, setInspectedPrompt] = useState<StylePrompt | null>(null);

  useEffect(() => {
    if (!inspectedPrompt) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setInspectedPrompt(null);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedPrompt]);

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
  const isMultiSelect = activeCategory?.selectionMode === 'multiple';
  const selectedPresets = useMemo(() => {
    if (!activeCategory) return [];
    if (activeCategory.selectionMode === 'multiple') {
      const ids = new Set(activeSelection?.promptIds ?? []);
      return activePrompts.filter((p) => ids.has(p.id));
    }
    const single = activePrompts.find((p) => p.id === activeSelection?.promptId);
    return single ? [single] : [];
  }, [activeCategory, activePrompts, activeSelection]);

  function isPresetSelected(categoryId: string, promptId: string): boolean {
    const cat = categories.find((c) => c.id === categoryId);
    const sel = state.categories[categoryId];
    if (cat?.selectionMode === 'multiple') {
      return Boolean(sel?.promptIds?.includes(promptId));
    }
    return sel?.promptId === promptId;
  }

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
    const cat = categories.find((c) => c.id === categoryId);
    setState((prev) => {
      const current = prev.categories[categoryId] ?? {
        promptId: null,
        promptIds: [],
        customText: '',
      };
      if (cat?.selectionMode === 'multiple') {
        const list = current.promptIds ?? [];
        const exists = list.includes(promptId);
        const nextPromptIds = exists ? list.filter((id) => id !== promptId) : [...list, promptId];
        return {
          ...prev,
          categories: {
            ...prev.categories,
            [categoryId]: {
              ...current,
              promptIds: nextPromptIds,
            },
          },
        };
      }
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
      const current = prev.categories[categoryId] ?? {
        promptId: null,
        promptIds: [],
        customText: '',
      };
      return {
        ...prev,
        categories: {
          ...prev.categories,
          [categoryId]: {
            ...current,
            promptId: null,
            promptIds: [],
          },
        },
      };
    });
  }

  function toggleCategoryNegative(categoryId: string, clause: string) {
    setState((prev) => {
      const current = prev.categories[categoryId] ?? { promptId: null, customText: '' };
      const list = current.selectedNegatives ?? [];
      const exists = list.includes(clause);
      const nextList = exists ? list.filter((item) => item !== clause) : [...list, clause];
      return {
        ...prev,
        categories: {
          ...prev.categories,
          [categoryId]: {
            ...current,
            selectedNegatives: nextList,
          },
        },
      };
    });
  }

  function setCategoryNegatives(categoryId: string, nextList: string[]) {
    setState((prev) => {
      const current = prev.categories[categoryId] ?? { promptId: null, customText: '' };
      return {
        ...prev,
        categories: {
          ...prev.categories,
          [categoryId]: {
            ...current,
            selectedNegatives: nextList,
          },
        },
      };
    });
  }

  function setCategoryCustomNegative(categoryId: string, customNegativeText: string) {
    setState((prev) => {
      const current = prev.categories[categoryId] ?? { promptId: null, customText: '' };
      return {
        ...prev,
        categories: {
          ...prev.categories,
          [categoryId]: {
            ...current,
            customNegativeText,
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
              const isSelected = Boolean(
                sel?.promptId || (sel?.promptIds && sel.promptIds.length > 0),
              );
              const hasCustom = Boolean(sel?.customText && sel.customText.trim().length > 0);
              const hasNegs = Boolean(
                (sel?.selectedNegatives && sel.selectedNegatives.length > 0) ||
                (sel?.customNegativeText && sel.customNegativeText.trim().length > 0),
              );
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
                  {isSelected || hasCustom || hasNegs ? (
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
                    {isMultiSelect ? <Badge tone="info">{s.categoryBadgeMultiMode}</Badge> : null}
                    {selectedPresets.length > 0 ? (
                      <Badge tone="info">
                        {isMultiSelect
                          ? s.categoryBadgeMultiSelected(selectedPresets.length)
                          : s.categoryBadgeSelected}
                      </Badge>
                    ) : null}
                    {activeSelection?.customText?.trim() ? (
                      <Badge tone="ok">{s.categoryBadgeCustom}</Badge>
                    ) : null}
                  </div>
                  <p className="text-ink-muted text-sm">{activeCategory.description}</p>
                  {isMultiSelect ? (
                    <p className="text-xs font-medium text-accent-text">{s.categoryMultiHint}</p>
                  ) : null}
                </div>

                {selectedPresets.length > 0 ? (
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
                    selected={isPresetSelected(activeCategory.id, prompt.id)}
                    onSelect={(promptId) => selectPreset(activeCategory.id, promptId)}
                    onInspect={(p) => setInspectedPrompt(p)}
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

              <div className="flex flex-col gap-3 rounded-lg border border-line bg-sunken/40 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-ink">{s.negativeHelpersTitle}</p>
                    <p className="text-xs text-ink-faint">{s.negativeHelpersHint}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {activeCategory.suggestedNegatives &&
                    activeCategory.suggestedNegatives.length > 0 ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setCategoryNegatives(
                            activeCategory.id,
                            activeCategory.suggestedNegatives ?? [],
                          )
                        }
                      >
                        {s.addAllNegatives}
                      </Button>
                    ) : null}
                    {(activeSelection?.selectedNegatives?.length ?? 0) > 0 ||
                    Boolean(activeSelection?.customNegativeText?.trim()) ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setCategoryNegatives(activeCategory.id, []);
                          setCategoryCustomNegative(activeCategory.id, '');
                        }}
                      >
                        {s.clearNegatives}
                      </Button>
                    ) : null}
                  </div>
                </div>

                {activeCategory.suggestedNegatives &&
                activeCategory.suggestedNegatives.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {activeCategory.suggestedNegatives.map((neg) => {
                      const active = activeSelection?.selectedNegatives?.includes(neg) ?? false;
                      return (
                        <button
                          key={neg}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleCategoryNegative(activeCategory.id, neg)}
                          className={cx(
                            'inline-flex items-center gap-1 rounded-md border px-2.5 py-1 font-mono text-xs transition-colors',
                            active
                              ? 'border-danger/50 bg-danger-soft text-ink'
                              : 'text-ink-muted border-line bg-surface hover:border-ink-faint/50 hover:text-ink',
                          )}
                        >
                          <span>{active ? `− ${neg}` : `+ ${neg}`}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {getStyleNegativeClauses(selectedPresets).length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2">
                    <span className="text-xs text-ink-faint">{s.styleNegativeLabel}</span>
                    {getStyleNegativeClauses(selectedPresets).map((clause) => (
                      <Badge key={clause} tone="warn">
                        {clause}
                      </Badge>
                    ))}
                  </div>
                ) : null}

                <TextInput
                  label={s.customNegativeLabel}
                  value={activeSelection?.customNegativeText ?? ''}
                  onChange={(val) => setCategoryCustomNegative(activeCategory.id, val)}
                  placeholder={s.customNegativePlaceholder}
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
                  {selectedPresets.length > 0
                    ? `${s.selectedPresetLabel}: ${selectedPresets.map((p) => p.title).join(', ')}`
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
              text={assembled.negativePrompt}
              label={s.copyNegative}
              disabled={!assembled.negativePrompt}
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

      {inspectedPrompt ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={inspectedPrompt.title}
          onClick={() => setInspectedPrompt(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-lift"
          >
            <header className="flex items-center justify-between gap-3 border-b border-line bg-sunken/60 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <h3 className="truncate text-base font-semibold text-ink">
                  {inspectedPrompt.title}
                </h3>
                <Badge>{inspectedPrompt.aspect}</Badge>
              </div>
              <Button
                variant="ghost"
                size="sm"
                icon={<X aria-hidden="true" />}
                aria-label={s.closePreview}
                onClick={() => setInspectedPrompt(null)}
              >
                {s.closePreview}
              </Button>
            </header>

            <div className="flex items-center justify-center overflow-hidden bg-sunken p-4">
              <img
                src={getPreviewImageUrl(inspectedPrompt)}
                alt={inspectedPrompt.title}
                className="max-h-[60vh] w-full rounded-lg object-contain"
              />
            </div>

            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3">
              <p className="text-ink-muted min-w-0 flex-1 font-mono text-xs">
                {inspectedPrompt.prompt}
              </p>
              <Button
                variant={
                  isPresetSelected(inspectedPrompt.categoryId, inspectedPrompt.id)
                    ? 'secondary'
                    : 'primary'
                }
                size="sm"
                onClick={() => {
                  selectPreset(inspectedPrompt.categoryId, inspectedPrompt.id);
                  setInspectedPrompt(null);
                }}
              >
                {isPresetSelected(inspectedPrompt.categoryId, inspectedPrompt.id)
                  ? s.selectedPresetFromModal
                  : s.selectPresetFromModal}
              </Button>
            </footer>
          </div>
        </div>
      ) : null}
    </ToolLayout>
  );
}
