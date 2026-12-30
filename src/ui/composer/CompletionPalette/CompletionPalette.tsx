// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useCallback, type ReactNode } from "react";
import { Icon, VendorMark } from "../../components/Icon/Icon";
import { slideOutRef } from "../../helpers/motion";
import { CompletionPaletteGroup } from "../CompletionPaletteGroup/CompletionPaletteGroup";
import { CompletionPaletteOption } from "../CompletionPaletteOption/CompletionPaletteOption";
import { paletteReplacement, slashCommandIcon, type PaletteOption } from "../helpers/palette-items";
import { providerIconOf } from "../helpers/vendor";
import type { CompletionPaletteState } from "../hooks/use-completion-palette";

/**
 * Renders the suggestion list that pops up while you type in the
 * composer. Type `@` to list workspace files you can mention, `$` to
 * pick the model that answers, `#` to reference a GitHub issue or pull
 * request, or `/` to list slash commands and, after a command, the
 * options it accepts; each
 * entry can be chosen with the mouse or with the arrow keys and
 * Enter/Tab. Entries are grouped and groups can be collapsed with
 * their header. Until files or issues arrive the list holds a loading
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
    setCollapsedSlashGroups,
    setCollapsedModelGroups,
    setCollapsedIssueGroups,
    pickOption,
    pickModel,
  } = palette;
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
      onPick={(chosen) => {
        if (chosen.model) {
          pickModel(chosen.model);
        } else {
          pickOption(paletteReplacement(trigger.kind, chosen.value));
        }
      }}
    />
  );

  return (
    <div className="omp-palette" role="listbox" ref={rootRef}>
      {paletteError ? (
        <div className="omp-popover-empty">{paletteError}</div>
      ) : isLoading ? (
        <div className="omp-popover-empty" role="status">
          {trigger.kind === "issue"
            ? l10n.t("Loading issues and pull requests…")
            : l10n.t("Loading files…")}
        </div>
      ) : trigger.kind === "slash" ? (
        slashGroups.map((group) => {
          const isCollapsed = collapsedSlashGroups.has(group.source);
          return (
            <CompletionPaletteGroup
              key={group.source}
              label={group.label}
              icon={<Icon name={slashCommandIcon(group.source)} />}
              isCollapsed={isCollapsed}
              onToggle={() =>
                setCollapsedSlashGroups((previous) => {
                  const next = new Set(previous);
                  if (next.has(group.source)) {
                    next.delete(group.source);
                  } else {
                    next.add(group.source);
                  }
                  return next;
                })
              }
            >
              {group.options.map((option) => renderOption(option, activeOptions.indexOf(option)))}
            </CompletionPaletteGroup>
          );
        })
      ) : trigger.kind === "model" ? (
        modelGroups.map((group) => {
          const isCollapsed = collapsedModelGroups.has(group.provider);
          const provider = providerIconOf(group.provider);
          return (
            <CompletionPaletteGroup
              key={group.provider}
              label={provider?.name ?? group.provider}
              icon={provider ? <VendorMark mark={provider.mark} /> : <Icon name="chip" />}
              isCollapsed={isCollapsed}
              onToggle={() =>
                setCollapsedModelGroups((previous) => {
                  const next = new Set(previous);
                  if (next.has(group.provider)) {
                    next.delete(group.provider);
                  } else {
                    next.add(group.provider);
                  }
                  return next;
                })
              }
            >
              {group.options.map((option) => renderOption(option, activeOptions.indexOf(option)))}
            </CompletionPaletteGroup>
          );
        })
      ) : trigger.kind === "issue" ? (
        issueGroups.map((group) => (
          <CompletionPaletteGroup
            key={group.id}
            label={group.label}
            icon={<Icon name={group.icon} />}
            isCollapsed={collapsedIssueGroups.has(group.id)}
            onToggle={() =>
              setCollapsedIssueGroups((previous) => {
                const next = new Set(previous);
                if (next.has(group.id)) {
                  next.delete(group.id);
                } else {
                  next.add(group.id);
                }
                return next;
              })
            }
          >
            {group.options.map((option) => renderOption(option, activeOptions.indexOf(option)))}
          </CompletionPaletteGroup>
        ))
      ) : (
        activeOptions.map(renderOption)
      )}
    </div>
  );
}
