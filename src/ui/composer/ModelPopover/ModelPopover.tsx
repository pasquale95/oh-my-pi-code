// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { modelPresetsOf } from "../../../protocol/model-presets";
import type { RpcSessionState } from "../../../protocol/omp";
import type { ModelSummary } from "../../../protocol/webview-messages";
import { usePopover } from "../../components/hooks/use-popover";
import { Icon, VendorMark } from "../../components/Icon/Icon";
import { searchByFields } from "../../helpers/field-search";
import { formatTokens } from "../../helpers/format";
import { revealOption } from "../../helpers/reveal-option";
import type { HostStore } from "../../state/store";
import { FilterRail } from "../FilterRail/FilterRail";
import { groupModelsByProvider } from "../helpers/group-models";
import { MODEL_PRESETS_ICON, MODEL_PRESETS_ID, modelCategories } from "../helpers/palette-items";
import { toggled } from "../helpers/toggled";
import { providerIconOf, shortModelName, vendorOf } from "../helpers/vendor";
import { defaultModelRow, useModelThinking } from "../hooks/use-model-thinking";
import { RoleChip } from "../RoleChip/RoleChip";
import { ThinkingBar } from "../ThinkingBar/ThinkingBar";

/** One visible row of an expanded group: a model of a provider, or a saved preset. */
type FlatRow =
  | { readonly provider: string; readonly model: ModelSummary; readonly preset?: undefined }
  | { readonly preset: string; readonly model?: undefined };

/**
 * Renders one model row's vendor glyph: the vendor's mark, else the
 * neutral chip.
 *
 * @param props the model whose vendor glyph to render
 * @returns the vendor glyph
 */
function ModelVendorGlyph({ model }: { model: ModelSummary }): ReactNode {
  const vendor = vendorOf(model.name);

  return vendor ? <VendorMark mark={vendor.mark} /> : <Icon name="chip" />;
}

/**
 * Renders a group header's provider glyph: the provider's mark, else the
 * neutral chip for unknown providers.
 *
 * @param provider the provider whose glyph to render
 * @returns the provider glyph
 */
function ProviderGlyph({ provider }: { provider: string }): ReactNode {
  const provider_ = providerIconOf(provider);

  return provider_ ? (
    <span className="omp-provider-mark">
      <VendorMark mark={provider_.mark} />
    </span>
  ) : (
    <Icon name="chip" />
  );
}

/**
 * The model picker popover, spawning above the whole composer at the
 * dock's full width.
 *
 * A column of icons on the left, one for the saved presets and one per provider,
 * filters the list: a click turns a group on or off, several can be on, and with
 * none on everything shows. Only groups with a match for the search have an icon.
 *
 * It opens with the current model highlighted. The slider at the foot sets the
 * thinking level of the highlighted model: at once when that is the current
 * model, otherwise together with picking it. The mouse does not move the
 * highlight, because on its way to the slider it would change the slider's model.
 *
 * The saved model presets come first. The highlight starts on one only when the search or
 * the filter leaves no model, because switching a preset can also change the one new
 * sessions start on.
 *
 * Search input on top, then rows grouped by provider — header casing
 * comes from the vendor map — each row: vendor mark + short model name +
 * the roles omp gives the model + right-aligned context window + a check
 * on the active model. Fetches
 * the narrowed catalog on open via requestModels — the snapshot doesn't
 * carry the catalog (hundreds of entries that only matter while this
 * popover is open). Same keyboard model as the composer palette: arrows
 * wrap, Enter accepts, Escape dismisses. While the search is empty, the left
 * and right arrows move the slider.
 *
 * @param sessionState omp's own session state, when a session exists
 * @param store used to fetch models and send the setModel and setModelPreset intents
 * @param onClose called after a pick or dismissal
 * @param takeFocus whether opening moves the focus into the search
 * @returns the popover
 */
export function ModelPopover({
  sessionState,
  store,
  onClose,
  takeFocus = true,
}: {
  sessionState: RpcSessionState | undefined;
  store: HostStore;
  onClose: () => void;
  takeFocus?: boolean;
}): ReactNode {
  const [models, setModels] = useState<readonly ModelSummary[]>();
  const [error, setError] = useState(false);
  const [query, setQuery] = useState("");
  // The row the arrow keys moved to; until then the default row is highlighted.
  const [selected, setSelected] = useState<number>();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  // The providers, or the presets, the user turned on.
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [listHeight, setListHeight] = useState<number>();
  const { ref, close } = usePopover<HTMLDivElement>(onClose, takeFocus);
  const stepRef = useRef<((delta: number) => void) | null>(null);
  const idPrefix = useId();

  useEffect(() => {
    let active = true;
    setError(false);
    store
      .requestModels()
      .then((result) => {
        if (active) {
          setModels(result);
        }
      })
      .catch(() => {
        if (active) {
          setError(true);
        }
      });

    return () => {
      active = false;
    };
  }, [store]);
  const listRef = useRef<HTMLDivElement>(null);

  // Only groups with a match have an icon, in catalog order, so typing does not shuffle them.
  const presets = useMemo(() => modelPresetsOf(sessionState), [sessionState]);
  const matchedPresets = useMemo(
    () => searchByFields(presets.names, query, (name) => [name]),
    [presets, query],
  );
  const matches = useMemo(() => groupModelsByProvider(models ?? [], query), [models, query]);
  const categories = useMemo(() => {
    const matched = new Set(matches.map((group) => group.provider));

    return modelCategories(models ?? [], matchedPresets.length > 0).filter(
      ({ id }) => id === MODEL_PRESETS_ID || matched.has(id),
    );
  }, [models, matches, matchedPresets]);

  // A choice counts only while its icon shows, because the user could not turn it off otherwise.
  const filter = useMemo(
    () => new Set(categories.map(({ id }) => id).filter((id) => picked.has(id))),
    [categories, picked],
  );
  const groups = useMemo(
    () => matches.filter((group) => filter.size === 0 || filter.has(group.provider)),
    [matches, filter],
  );

  const hasPresetGroup =
    matchedPresets.length > 0 && (filter.size === 0 || filter.has(MODEL_PRESETS_ID));
  const isPresetsOnly = filter.size === 1 && filter.has(MODEL_PRESETS_ID);

  // Collapsed groups hide their rows everywhere: render, keyboard
  // navigation, and Enter/Tab pick all read from the visible list only.
  const visibleFlat = useMemo(
    (): readonly FlatRow[] => [
      ...(hasPresetGroup && !collapsed.has(MODEL_PRESETS_ID)
        ? matchedPresets.map((preset) => ({ preset }))
        : []),
      ...groups.flatMap((group) =>
        collapsed.has(group.provider)
          ? []
          : group.models.map((model) => ({ provider: group.provider, model })),
      ),
    ],
    [hasPresetGroup, matchedPresets, groups, collapsed],
  );
  const active = sessionState?.model;

  // Without a row to start from, none is highlighted (-1). While the models load, one may still
  // match the search, so the search does not start on a preset yet.
  const search = query.trim();
  const isSettled = models !== undefined || error;
  const defaultIndex = defaultModelRow(
    visibleFlat,
    sessionState,
    search,
    isPresetsOnly || (isSettled && groups.length === 0 && search !== ""),
  );
  const selectedClamped = Math.min(selected ?? defaultIndex, visibleFlat.length - 1);

  // Rows never scroll into view on their own, neither the first highlighted one nor the next ones.
  useEffect(() => {
    revealOption(listRef.current?.querySelector(`[data-selected="true"]`));
  }, [selectedClamped, models]);

  // The slider follows the highlighted model; on a preset or without a row it stays with the
  // current one.
  const highlighted = visibleFlat[selectedClamped];
  const thinking = useModelThinking(store, sessionState, highlighted?.model);

  /**
   * Switches to a preset, or to a model with the level chosen for it on the slider, and closes
   * the picker.
   *
   * @param row the picked row
   */
  const pick = (row: FlatRow) => {
    if (row.preset !== undefined) {
      store.sendIntent({ kind: "setModelPreset", preset: row.preset });
    } else {
      thinking.switchTo(row.model);
    }
    close("composer");
  };

  /**
   * Collapses or expands a group. The rows shift, so a kept position could land on a preset.
   *
   * @param id the provider, or the id of the presets
   */
  const toggleGroup = (id: string) => {
    setCollapsed((prev) => toggled(prev, id));
    setSelected(undefined);
  };

  // The combobox controls the listbox holding the highlighted row; ids follow render order.
  const activeOptionId = highlighted ? `${idPrefix}-option-${selectedClamped}` : undefined;
  let activeListId: string | undefined;
  if (highlighted?.preset !== undefined) {
    activeListId = `${idPrefix}-presets`;
  } else if (highlighted) {
    activeListId = `${idPrefix}-list-${groups.findIndex((group) => group.provider === highlighted.provider)}`;
  }

  return (
    <div
      ref={ref}
      className="omp-popover omp-model-popover"
      role="dialog"
      aria-label={l10n.t("Pick a model")}
      tabIndex={-1}
    >
      <div className="omp-model-body">
        <FilterRail
          label={l10n.t("Filter by provider")}
          filters={categories.map(({ id, label, icon }) => ({
            id,
            name: label,
            title: icon ? l10n.t("Show {0}", label) : l10n.t("Show {0} models", label),
            // Providers without a mark would all look the same as chips, so they get a letter.
            icon: icon ? (
              <Icon name={icon} />
            ) : providerIconOf(id) ? (
              <ProviderGlyph provider={id} />
            ) : undefined,
          }))}
          selected={filter}
          onToggle={(provider) => {
            // The filtered list gets no shorter, so the icons stay under the pointer.
            if (filter.size === 0) {
              setListHeight(listRef.current?.offsetHeight);
            }
            setPicked((prev) => toggled(prev, provider));
            setSelected(undefined);
          }}
        />
        <div className="omp-model-main">
          <input
            className="omp-popover-search"
            type="text"
            role="combobox"
            aria-label={l10n.t("Search models")}
            aria-expanded={Boolean(highlighted)}
            aria-controls={activeListId}
            aria-autocomplete="list"
            aria-activedescendant={activeOptionId}
            placeholder={l10n.t("Search models…")}
            value={query}
            autoFocus={takeFocus}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(undefined);
            }}
            onKeyDown={(e) => {
              // Leave keys to the IME while it composes, so Enter accepts a candidate instead of picking.
              if (e.nativeEvent.isComposing) {
                return;
              }
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelected(
                  visibleFlat.length ? (selectedClamped + 1) % visibleFlat.length : undefined,
                );
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                const previous = selectedClamped > 0 ? selectedClamped - 1 : visibleFlat.length - 1;
                setSelected(visibleFlat.length ? previous : undefined);
              } else if (!query && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
                // An empty search has no text to move through.
                e.preventDefault();
                stepRef.current?.(e.key === "ArrowRight" ? 1 : -1);
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (highlighted) {
                  pick(highlighted);
                }
              }
            }}
          />
          <div
            ref={listRef}
            className="omp-model-popover-list"
            style={
              filter.size > 0 && listHeight
                ? ({ "--omp-held-height": `${listHeight}px` } as CSSProperties)
                : undefined
            }
          >
            {hasPresetGroup ? (
              <div data-option-group>
                <button
                  type="button"
                  className="omp-popover-group"
                  aria-expanded={!collapsed.has(MODEL_PRESETS_ID)}
                  onClick={() => toggleGroup(MODEL_PRESETS_ID)}
                >
                  <Icon name={MODEL_PRESETS_ICON} />
                  {l10n.t("Model presets")}
                  <span className="omp-popover-chev" data-open={!collapsed.has(MODEL_PRESETS_ID)} />
                </button>
                {collapsed.has(MODEL_PRESETS_ID) ? null : (
                  <div
                    id={`${idPrefix}-presets`}
                    role="listbox"
                    aria-label={l10n.t("Model presets")}
                  >
                    {/* Presets are the first visible rows, so their position is their index. */}
                    {matchedPresets.map((preset, index) => (
                      <div
                        key={preset}
                        id={`${idPrefix}-option-${index}`}
                        role="option"
                        aria-selected={index === selectedClamped}
                        aria-checked={presets.active === preset}
                        className="omp-popover-row"
                        data-selected={index === selectedClamped}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => pick({ preset })}
                      >
                        <Icon name={MODEL_PRESETS_ICON} />
                        <span className="omp-popover-label">{preset}</span>
                        {presets.active === preset ? <Icon name="check" /> : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
            {isPresetsOnly ? null : error ? (
              <div className="omp-popover-empty" role="status">
                {l10n.t("Couldn’t load models.")}
              </div>
            ) : models === undefined ? (
              <div className="omp-popover-empty" role="status">
                {l10n.t("Loading models…")}
              </div>
            ) : groups.length === 0 && !hasPresetGroup ? (
              <div className="omp-popover-empty" role="status">
                {l10n.t("No models match “{0}”", query)}
              </div>
            ) : (
              groups.map((group, groupIndex) => {
                const isCollapsed = collapsed.has(group.provider);
                const label =
                  categories.find(({ id }) => id === group.provider)?.label ?? group.provider;

                // The collapse button sits between per-provider lists so no list holds a button.
                return (
                  <div key={group.provider} data-option-group>
                    <button
                      type="button"
                      className="omp-popover-group"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleGroup(group.provider)}
                    >
                      <ProviderGlyph provider={group.provider} />
                      {label}
                      <span className="omp-popover-chev" data-open={!isCollapsed} />
                    </button>
                    {isCollapsed ? null : (
                      <div
                        id={`${idPrefix}-list-${groupIndex}`}
                        role="listbox"
                        aria-label={l10n.t("{0} models", label)}
                      >
                        {group.models.map((model) => {
                          const index = visibleFlat.findIndex(
                            (row) =>
                              row.model?.id === model.id && row.model.provider === group.provider,
                          );
                          const isActive =
                            active?.id === model.id && active?.provider === group.provider;

                          return (
                            <div
                              id={`${idPrefix}-option-${index}`}
                              key={model.id}
                              role="option"
                              aria-selected={index === selectedClamped}
                              aria-checked={isActive}
                              className="omp-popover-row"
                              data-selected={index === selectedClamped}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => pick({ provider: group.provider, model })}
                            >
                              <ModelVendorGlyph model={model} />
                              <span className="omp-model-name">
                                <span className="omp-popover-label">
                                  {shortModelName(model.name)}
                                </span>
                                {model.roles?.map(({ role, label: tag, auto }) => (
                                  <RoleChip key={role} role={role} label={tag} isAuto={auto} />
                                ))}
                              </span>
                              <span className="omp-popover-value">
                                {model.contextWindow
                                  ? l10n.t("{0} ctx", formatTokens(model.contextWindow))
                                  : ""}
                              </span>
                              {isActive ? <Icon name="check" /> : null}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
      {thinking.model ? (
        <ThinkingBar
          key={thinking.model}
          levels={thinking.levels}
          level={thinking.level}
          isAuto={thinking.isAuto}
          model={thinking.model}
          onSelect={thinking.onSelect}
          onAccept={() => {
            // On a preset the slider belongs to the current model, so Enter there picks nothing.
            if (highlighted?.model) {
              pick(highlighted);
            }
          }}
          stepRef={stepRef}
        />
      ) : null}
    </div>
  );
}
