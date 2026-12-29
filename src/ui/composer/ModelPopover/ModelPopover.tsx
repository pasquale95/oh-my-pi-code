// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { modelPresetsOf } from "../../../protocol/model-presets";
import type { RpcSessionState } from "../../../protocol/omp";
import type { ModelSummary } from "../../../protocol/webview-messages";
import { usePopover } from "../../components/hooks/use-popover";
import { Icon, VendorMark } from "../../components/Icon/Icon";
import { formatTokens } from "../../helpers/format";
import { revealOption } from "../../helpers/reveal-option";
import type { HostStore } from "../../state/store";
import { groupModelsByProvider } from "../helpers/group-models";
import { providerIconOf, shortModelName, vendorOf } from "../helpers/vendor";

/** One visible row: model rows of expanded groups only. */
interface FlatRow {
  // Provider the model belongs to, for group headers and picks.
  readonly provider: string;
  // The model this row selects.
  readonly model: ModelSummary;
}

/**
 * Derives the popover's grouped rows and flat display order from the shared
 * provider grouping.
 *
 * @param models the narrowed catalog
 * @param query the search text
 * @returns provider-grouped rows and their displayed flat order
 */
function groupModels(
  models: readonly ModelSummary[],
  query: string,
): {
  groups: readonly { provider: string; models: readonly ModelSummary[] }[];
  flat: readonly FlatRow[];
} {
  const groups = groupModelsByProvider(models, query);

  return {
    groups,
    flat: groups.flatMap((group) =>
      group.models.map((model) => ({ provider: group.provider, model })),
    ),
  };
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
 * Search input on top, then rows grouped by provider — header casing
 * comes from the vendor map — each row: vendor mark + short model name +
 * right-aligned context window + a check on the active model. Fetches
 * the narrowed catalog on open via requestModels — the snapshot doesn't
 * carry the catalog (hundreds of entries that only matter while this
 * popover is open). Same keyboard model as the composer palette: arrows
 * wrap, Enter and Tab accept, Escape dismisses.
 *
 * @param sessionState omp's own session state, when a session exists
 * @param store used to fetch models and send the setModel intent
 * @param onClose called after a pick or dismissal
 * @returns the popover
 */
export function ModelPopover({
  sessionState,
  store,
  onClose,
}: {
  sessionState: RpcSessionState | undefined;
  store: HostStore;
  onClose: () => void;
}): ReactNode {
  const [models, setModels] = useState<readonly ModelSummary[]>();
  const [error, setError] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const { ref, close } = usePopover<HTMLDivElement>(onClose);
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

  // Arrow-key selection moves off-screen otherwise: the list is capped
  // (ModelPopover.css) but rows never scroll into view on their own.
  useEffect(() => {
    revealOption(listRef.current?.querySelector(`[data-selected="true"]`));
  }, [selected]);

  const { groups, flat } = useMemo(() => groupModels(models ?? [], query), [models, query]);

  // Collapsed groups hide their model rows everywhere: render, keyboard
  // navigation, and Enter/Tab pick all read from the visible list only.
  const visibleFlat = useMemo(
    () => flat.filter((row) => !collapsed.has(row.provider)),
    [flat, collapsed],
  );
  const presets = modelPresetsOf(sessionState);
  const matches = presets.names.filter((name) =>
    name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const choices = [...matches, ...visibleFlat];
  const selectedClamped = Math.min(selected, Math.max(0, choices.length - 1));
  const active = sessionState?.model;

  const pick = (row: FlatRow | string) => {
    if (typeof row === "string") {
      store.sendIntent({ kind: "setModelPreset", preset: row });
      close("composer");
      return;
    }
    store.sendIntent({ kind: "setModel", provider: row.provider, modelId: row.model.id });
    close("composer");
  };

  // The combobox controls the provider listbox holding the highlighted row; ids follow render order.
  const highlighted = choices[selectedClamped];
  const activeOptionId = highlighted ? `${idPrefix}-option-${selectedClamped}` : undefined;
  const activeListId =
    typeof highlighted === "string"
      ? `${idPrefix}-presets`
      : highlighted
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
        autoFocus
        onChange={(e) => {
          setQuery(e.target.value);
          setSelected(0);
        }}
        onKeyDown={(e) => {
          // Leave keys to the IME while it composes, so Enter accepts a candidate instead of picking.
          if (e.nativeEvent.isComposing) {
            return;
          }
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setSelected((i) => (choices.length ? (i + 1) % choices.length : 0));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setSelected((i) => (choices.length ? (i - 1 + choices.length) % choices.length : 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            const row = choices[selectedClamped];
            if (row) {
              pick(row);
            }
          }
        }}
      />
      <div ref={listRef} className="omp-model-popover-list">
        {error && matches.length === 0 ? (
          <div className="omp-popover-empty" role="status">
            {l10n.t("Couldn’t load models.")}
          </div>
        ) : models === undefined && matches.length === 0 ? (
          <div className="omp-popover-empty" role="status">
            {l10n.t("Loading models…")}
          </div>
        ) : models !== undefined && flat.length === 0 && matches.length === 0 ? (
          <div className="omp-popover-empty" role="status">
            {l10n.t("No models match “{0}”", query)}
          </div>
        ) : (
          <>
            {matches.length > 0 ? (
              <div data-option-group>
                <div className="omp-popover-group">{l10n.t("Model presets")}</div>
                <div role="listbox" id={`${idPrefix}-presets`} aria-label={l10n.t("Model presets")}>
                  {matches.map((name, index) => {
                    return (
                      <div
                        key={name}
                        id={`${idPrefix}-option-${index}`}
                        role="option"
                        aria-selected={index === selectedClamped}
                        aria-checked={presets.active === name}
                        className="omp-popover-row"
                        data-selected={index === selectedClamped}
                        onMouseDown={(event) => event.preventDefault()}
                        onMouseMove={() => setSelected(index)}
                        onClick={() => pick(name)}
                      >
                        <span className="omp-popover-label">{name}</span>
                        {presets.active === name ? <Icon name="check" /> : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
            {error ? (
              <div className="omp-popover-empty" role="status">
                {l10n.t("Couldn’t load models.")}
              </div>
            ) : models === undefined ? (
              <div className="omp-popover-empty" role="status">
                {l10n.t("Loading models…")}
              </div>
            ) : (
              groups.map((group, groupIndex) => {
                const isCollapsed = collapsed.has(group.provider);
                const label = group.provider.charAt(0).toUpperCase() + group.provider.slice(1);

                // The collapse button sits between per-provider lists so no list holds a button.
                return (
                  <div key={group.provider} data-option-group>
                    <button
                      type="button"
                      className="omp-popover-group"
                      aria-expanded={!isCollapsed}
                      onClick={() =>
                        setCollapsed((prev) => {
                          const next = new Set(prev);
                          if (next.has(group.provider)) {
                            next.delete(group.provider);
                          } else {
                            next.add(group.provider);
                          }

                          return next;
                        })
                      }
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
                          const index =
                            matches.length +
                            visibleFlat.findIndex(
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
                              onMouseMove={() => setSelected(index)}
                            >
                              <ModelVendorGlyph model={model} />
                              <span className="omp-popover-label">
                                {shortModelName(model.name)}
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
          </>
        )}
      </div>
    </div>
  );
}
