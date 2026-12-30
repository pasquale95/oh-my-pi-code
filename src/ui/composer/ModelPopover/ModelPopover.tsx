// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { RpcSessionState } from "../../../protocol/omp";
import type { ModelSummary } from "../../../protocol/webview-messages";
import { usePopover } from "../../components/hooks/use-popover";
import { Icon, VendorMark } from "../../components/Icon/Icon";
import { formatTokens } from "../../helpers/format";
import { revealOption } from "../../helpers/reveal-option";
import type { HostStore } from "../../state/store";
import { FilterRail } from "../FilterRail/FilterRail";
import { groupModelsByProvider } from "../helpers/group-models";
import { toggled } from "../helpers/toggled";
import { providerIconOf, shortModelName, vendorOf } from "../helpers/vendor";
import { currentModelIndex, useModelThinking } from "../hooks/use-model-thinking";
import { RoleChip } from "../RoleChip/RoleChip";
import { ThinkingBar } from "../ThinkingBar/ThinkingBar";

/** One visible row: model rows of expanded groups only. */
interface FlatRow {
  // Provider the model belongs to, for group headers and picks.
  readonly provider: string;
  // The model this row selects.
  readonly model: ModelSummary;
}

/**
 * Names a provider the way its group header and its filter button show it.
 *
 * @param provider the provider id omp reports
 * @returns the id with a capital first letter
 */
function providerLabel(provider: string): string {
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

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
 * A column of provider icons on the left filters the list: a click turns a
 * provider on or off, several can be on, and with none on every model shows.
 * Only providers with a match for the search have an icon.
 *
 * It opens with the current model highlighted. The slider at the foot sets the
 * thinking level of the highlighted model: at once when that is the current
 * model, otherwise together with picking it. The mouse does not move the
 * highlight, because on its way to the slider it would change the slider's model.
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
 * @param store used to fetch models and send the setModel intent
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
  // The providers the user turned on.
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

  // Measure the whole list: a filtered one keeps this height, so the icons stay under the pointer.
  useLayoutEffect(() => {
    if (models && listRef.current) {
      setListHeight(listRef.current.offsetHeight);
    }
  }, [models]);

  // Only providers with a match have an icon, in catalog order, so typing does not shuffle them.
  const matches = useMemo(() => groupModelsByProvider(models ?? [], query), [models, query]);
  const providers = useMemo(() => {
    const matched = new Set(matches.map((group) => group.provider));

    return [...new Set((models ?? []).map((model) => model.provider))].filter((provider) =>
      matched.has(provider),
    );
  }, [models, matches]);

  // A choice counts only while its icon shows, because the user could not turn it off otherwise.
  const filter = useMemo(
    () => new Set(providers.filter((provider) => picked.has(provider))),
    [providers, picked],
  );
  const groups = useMemo(
    () => matches.filter((group) => filter.size === 0 || filter.has(group.provider)),
    [matches, filter],
  );

  // Collapsed groups hide their model rows everywhere: render, keyboard
  // navigation, and Enter/Tab pick all read from the visible list only.
  const visibleFlat = useMemo(
    () =>
      groups.flatMap((group): readonly FlatRow[] =>
        collapsed.has(group.provider)
          ? []
          : group.models.map((model) => ({ provider: group.provider, model })),
      ),
    [groups, collapsed],
  );
  const active = sessionState?.model;

  // Start from the current model, or from the best match while searching.
  const defaultIndex = query
    ? 0
    : currentModelIndex(
        visibleFlat.map((row) => row.model),
        sessionState,
      );
  const selectedClamped = Math.max(0, Math.min(selected ?? defaultIndex, visibleFlat.length - 1));

  // Rows never scroll into view on their own, neither the first highlighted one nor the next ones.
  useEffect(() => {
    revealOption(listRef.current?.querySelector(`[data-selected="true"]`));
  }, [selectedClamped, models]);

  // The slider follows the highlighted model; without a row it stays with the current one.
  const highlighted = visibleFlat[selectedClamped];
  const thinking = useModelThinking(store, sessionState, highlighted?.model);

  /**
   * Switches to a model, with the level chosen for it on the slider, and closes the picker.
   *
   * @param row the picked row
   */
  const pick = (row: FlatRow) => {
    thinking.switchTo(row.model);
    close("composer");
  };

  // The combobox controls the provider listbox holding the highlighted row; ids follow render order.
  const activeOptionId = highlighted ? `${idPrefix}-option-${selectedClamped}` : undefined;
  const activeListId = highlighted
    ? `${idPrefix}-list-${groups.findIndex((group) => group.provider === highlighted.provider)}`
    : undefined;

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
          filters={providers.map((provider) => ({
            id: provider,
            name: providerLabel(provider),
            title: l10n.t("Show {0} models", providerLabel(provider)),
            // Providers without a mark would all look the same as chips, so they get a letter.
            icon: providerIconOf(provider) ? <ProviderGlyph provider={provider} /> : undefined,
          }))}
          selected={filter}
          onToggle={(provider) => {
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
                setSelected(visibleFlat.length ? (selectedClamped + 1) % visibleFlat.length : 0);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelected(
                  visibleFlat.length
                    ? (selectedClamped - 1 + visibleFlat.length) % visibleFlat.length
                    : 0,
                );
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
            style={filter.size > 0 && listHeight ? { height: listHeight } : undefined}
          >
            {error ? (
              <div className="omp-popover-empty" role="status">
                {l10n.t("Couldn’t load models.")}
              </div>
            ) : models === undefined ? (
              <div className="omp-popover-empty" role="status">
                {l10n.t("Loading models…")}
              </div>
            ) : groups.length === 0 ? (
              <div className="omp-popover-empty" role="status">
                {l10n.t("No models match “{0}”", query)}
              </div>
            ) : (
              groups.map((group, groupIndex) => {
                const isCollapsed = collapsed.has(group.provider);
                const label = providerLabel(group.provider);

                // The collapse button sits between per-provider lists so no list holds a button.
                return (
                  <div key={group.provider} data-option-group>
                    <button
                      type="button"
                      className="omp-popover-group"
                      aria-expanded={!isCollapsed}
                      onClick={() => setCollapsed((prev) => toggled(prev, group.provider))}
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
                            (row) => row.model.id === model.id && row.provider === group.provider,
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
            if (highlighted) {
              pick(highlighted);
            }
          }}
          stepRef={stepRef}
        />
      ) : null}
    </div>
  );
}
