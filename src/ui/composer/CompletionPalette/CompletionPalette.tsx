// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useCallback, useState, type CSSProperties, type ReactNode } from "react";
import { Icon, VendorMark } from "../../components/Icon/Icon";
import { slideOutRef } from "../../helpers/motion";
import { CompletionPaletteGroup } from "../CompletionPaletteGroup/CompletionPaletteGroup";
import { CompletionPaletteOption } from "../CompletionPaletteOption/CompletionPaletteOption";
import { FilterRail } from "../FilterRail/FilterRail";
import {
  MODEL_PRESETS_ID,
  slashCommandIcon,
  slashCommandKind,
  type PaletteOption,
} from "../helpers/palette-items";
import { toggled } from "../helpers/toggled";
import { providerIconOf } from "../helpers/vendor";
import type { CompletionPaletteState } from "../hooks/use-completion-palette";
import { ThinkingBar } from "../ThinkingBar/ThinkingBar";

/**
 * Renders the suggestion list that pops up while you type in the
 * composer. Type `@` to list workspace files you can mention, `$` to
 * pick the model that answers or a saved model preset, `#` to reference a GitHub issue or pull
 * request, or `/` to list slash commands and, after a command, the
 * options it accepts; each
 * entry can be chosen with the mouse or with the arrow keys and
 * Enter/Tab. Entries are grouped and groups can be collapsed with
 * their header. Next to every list but the files a column of icons filters
 * it by group, with one icon for each group that has a match. The `$`
 * list has the thinking slider of the highlighted model at its foot, like
 * the model picker. Until files or issues arrive the list holds a loading
 * notice, and when a request fails it becomes a single failure notice.
 *
 * @param palette the palette state and selection actions
 * @returns the palette, or null when it has no content
 */
export function CompletionPalette({ palette }: { palette: CompletionPaletteState }): ReactNode {
  // Omit the palette when there is no visible content or error.
  const {
    trigger,
    hasPaletteContent,
    paletteError,
    isLoading,
    paletteRef,
    slashGroups,
    modelGroups,
    activeOptions,
    selectedClamped,
    collapsedSlashGroups,
    collapsedModelGroups,
    collapsedIssueGroups,
    issueGroups,
    categories,
    filter,
    toggleFilter,
    setCollapsedSlashGroups,
    toggleModelGroup,
    setCollapsedIssueGroups,
    pickOption,
    thinking,
    thinkingStepRef,
    focusInput,
    onPaletteKeyDown,
  } = palette;
  const [fullHeight, setFullHeight] = useState<number>();
  const rootRef = useCallback(
    (root: HTMLDivElement | null) => {
      paletteRef.current = root;
      const slideOut = slideOutRef(root);

      return () => {
        paletteRef.current = null;
        slideOut?.();
      };
    },
    [paletteRef],
  );
  if (!trigger || !hasPaletteContent) {
    return null;
  }

  // Mouse and keyboard selection use the same option and replacement rules.
  const renderOption = (option: PaletteOption, index: number) => (
    <CompletionPaletteOption
      key={option.value}
      option={option}
      isSelected={index === selectedClamped}
      onPick={pickOption}
    />
  );

  // Every matching group can be filtered by its icon: a codicon, or the brand mark of a provider.
  const isModel = trigger.kind === "model";
  const filters = categories.map(({ id, label, icon, kind }) => {
    const provider = isModel ? providerIconOf(id) : undefined;

    return {
      id,
      name: label,
      title:
        isModel && id !== MODEL_PRESETS_ID
          ? l10n.t("Show {0} models", label)
          : l10n.t("Show {0}", label),
      icon: provider ? (
        <VendorMark mark={provider.mark} />
      ) : icon ? (
        <Icon name={icon} kind={kind} />
      ) : undefined,
    };
  });

  return (
    <div
      className="omp-palette"
      ref={rootRef}
      style={
        filter.size > 0 && fullHeight
          ? ({ "--omp-held-height": `${fullHeight}px` } as CSSProperties)
          : undefined
      }
    >
      <div className="omp-palette-body">
        {filters.length > 0 ? (
          <FilterRail
            label={isModel ? l10n.t("Filter by provider") : l10n.t("Filter by category")}
            filters={filters}
            selected={filter}
            onToggle={(id) => {
              // The filtered palette gets no shorter, so the icons stay under the pointer.
              if (filter.size === 0) {
                setFullHeight(paletteRef.current?.offsetHeight);
              }
              toggleFilter(id);
            }}
          />
        ) : null}
        <div className="omp-palette-list" role="listbox">
          {paletteError ? (
            <div className="omp-popover-empty">{paletteError}</div>
          ) : isLoading ? (
            <div className="omp-popover-empty" role="status">
              {trigger.kind === "issue"
                ? l10n.t("Loading issues and pull requests…")
                : l10n.t("Loading files…")}
            </div>
          ) : trigger.kind === "slash" ? (
            slashGroups.map((group) => (
              <CompletionPaletteGroup
                key={group.source}
                label={group.label}
                icon={
                  <Icon
                    name={slashCommandIcon(group.source)}
                    kind={slashCommandKind(group.source)}
                  />
                }
                isCollapsed={collapsedSlashGroups.has(group.source)}
                onToggle={() =>
                  setCollapsedSlashGroups((previous) => toggled(previous, group.source))
                }
              >
                {group.options.map((option) => renderOption(option, activeOptions.indexOf(option)))}
              </CompletionPaletteGroup>
            ))
          ) : trigger.kind === "model" ? (
            modelGroups.map((group) => {
              const provider = providerIconOf(group.provider);
              const category = categories.find(({ id }) => id === group.provider);

              return (
                <CompletionPaletteGroup
                  key={group.provider}
                  label={category?.label ?? group.provider}
                  icon={
                    provider ? (
                      <VendorMark mark={provider.mark} />
                    ) : (
                      <Icon name={category?.icon ?? "chip"} />
                    )
                  }
                  isCollapsed={collapsedModelGroups.has(group.provider)}
                  onToggle={() => toggleModelGroup(group.provider)}
                >
                  {group.options.map((option) =>
                    renderOption(option, activeOptions.indexOf(option)),
                  )}
                </CompletionPaletteGroup>
              );
            })
          ) : trigger.kind === "issue" ? (
            issueGroups.map((group) => (
              <CompletionPaletteGroup
                key={group.id}
                label={group.label}
                icon={<Icon name={group.icon} kind={group.kind} />}
                isCollapsed={collapsedIssueGroups.has(group.id)}
                onToggle={() => setCollapsedIssueGroups((previous) => toggled(previous, group.id))}
              >
                {group.options.map((option) => renderOption(option, activeOptions.indexOf(option)))}
              </CompletionPaletteGroup>
            ))
          ) : (
            activeOptions.map(renderOption)
          )}
        </div>
      </div>
      {isModel && thinking.model ? (
        // The mouse can use the slider, but typing goes on in the message box.
        <div
          onMouseDown={(event) => {
            if (!(event.target instanceof HTMLInputElement)) {
              event.preventDefault();
            }
          }}
          onPointerUp={focusInput}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              onPaletteKeyDown(event);
              focusInput();
            }
          }}
        >
          <ThinkingBar
            key={thinking.model}
            levels={thinking.levels}
            level={thinking.level}
            isAuto={thinking.isAuto}
            model={thinking.model}
            onSelect={thinking.onSelect}
            onAccept={() => {
              // On a preset the slider belongs to the current model, so Enter there picks nothing.
              const option = activeOptions[selectedClamped];
              if (option?.model) {
                pickOption(option);
              }
            }}
            stepRef={thinkingStepRef}
          />
        </div>
      ) : null}
    </div>
  );
}
