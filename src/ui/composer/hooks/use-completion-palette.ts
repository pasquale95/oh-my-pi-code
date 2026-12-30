// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type RefObject,
  type SetStateAction,
} from "react";
import type { RpcAvailableSlashCommand } from "../../../protocol/omp";
import type { IssueCatalog, ModelSummary } from "../../../protocol/webview-messages";
import { revealOption } from "../../helpers/reveal-option";
import type { HostStore } from "../../state/store";
import { useHostSnapshot } from "../../state/use-host-snapshot";
import { detectTrigger, type ComposerTrigger } from "../helpers/detect-trigger";
import { searchFiles } from "../helpers/file-search";
import type { MessageInputHandle } from "../helpers/message-editor";
import {
  groupIssueOptions,
  groupModelOptions,
  groupSlashCommands,
  issueCategories,
  mentionPaletteOptions,
  modelCategories,
  paletteReplacement,
  slashCategories,
  subcommandOptions,
  type IssuePaletteGroup,
  type ModelPaletteGroup,
  type PaletteCategory,
  type PaletteOption,
  type SlashCommandSource,
  type SlashPaletteGroup,
} from "../helpers/palette-items";
import { toggled } from "../helpers/toggled";
import { currentModelIndex, useModelThinking, type ModelThinking } from "./use-model-thinking";

const COMPLETION_PALETTE_FIELDS = [
  "workspaceFolders",
  "workingFolder",
  "activeFile",
  "sessionState",
] as const;

/** State and actions backing the composer's completion palette. */
export interface CompletionPaletteState {
  // The active trigger token, or undefined when the palette is closed.
  readonly trigger: ComposerTrigger;
  // Opens or closes the palette by setting or clearing the trigger.
  readonly setTrigger: Dispatch<SetStateAction<ComposerTrigger>>;
  // Slash-command groups matching the active "/" trigger.
  readonly slashGroups: readonly SlashPaletteGroup[];
  // Model groups matching the active "$" trigger.
  readonly modelGroups: readonly ModelPaletteGroup[];
  // Issue and pull request groups matching the active "#" trigger.
  readonly issueGroups: readonly IssuePaletteGroup[];
  // Command sources, model providers or issue kinds the open palette can be filtered by.
  readonly categories: readonly PaletteCategory[];
  // Ids of the categories to show; empty shows all of them.
  readonly filter: ReadonlySet<string>;
  // Turns one category of the filter on or off.
  readonly toggleFilter: (id: string) => void;
  // Options selectable right now, respecting collapsed groups.
  readonly activeOptions: readonly PaletteOption[];
  // Failure text shown in place of options when a catalog request fails.
  readonly paletteError: string | undefined;
  // Whether files or issues are still loading and there is no row to show yet.
  readonly isLoading: boolean;
  // Whether the palette has anything to show: options, a loading notice or an error.
  readonly hasPaletteContent: boolean;
  // Selected index, clamped to the visible option count.
  readonly selectedClamped: number;
  // Slash-command sources whose group headers are collapsed.
  readonly collapsedSlashGroups: ReadonlySet<SlashCommandSource>;
  // Model providers whose group headers are collapsed.
  readonly collapsedModelGroups: ReadonlySet<string>;
  // Issue group kinds whose headers are collapsed.
  readonly collapsedIssueGroups: ReadonlySet<IssuePaletteGroup["id"]>;
  // Collapses or expands a slash-command group.
  readonly setCollapsedSlashGroups: Dispatch<SetStateAction<ReadonlySet<SlashCommandSource>>>;
  // Collapses or expands a provider group.
  readonly setCollapsedModelGroups: Dispatch<SetStateAction<ReadonlySet<string>>>;
  // Collapses or expands an issue or pull request group.
  readonly setCollapsedIssueGroups: Dispatch<SetStateAction<ReadonlySet<IssuePaletteGroup["id"]>>>;
  // Ref of the palette container, used to keep the selection scrolled in.
  readonly paletteRef: RefObject<HTMLDivElement | null>;
  // Applies a text edit and re-detects the trigger at the new cursor; none opens right after a finished reference.
  readonly applyText: (nextText: string, cursor: number, isAfterReference?: boolean) => void;
  // Replaces the active trigger with the chosen option's text.
  readonly pickOption: (replacement: string) => void;
  // Picks a model, closing the trigger and switching without sending.
  readonly pickModel: (model: ModelSummary) => void;
  // Thinking slider of the highlighted model in the "$" list.
  readonly thinking: ModelThinking;
  // Receives the function that moves the slider while it shows.
  readonly thinkingStepRef: RefObject<((delta: number) => void) | null>;
  // Returns the focus to the message box.
  readonly focusInput: () => void;
  // Handles a palette key; returns whether the key was consumed.
  readonly onPaletteKeyDown: (event: KeyboardEvent<HTMLElement>) => boolean;
}

/** Models used while no model catalog has loaded. */
const NO_MODELS: readonly ModelSummary[] = [];

/**
 * Loads one catalog while `active`, resetting to empty whenever it deactivates or reloads.
 * With a `scope`, the last loaded value stays available as `previous`, to show while a new load runs.
 *
 * @param active whether the catalog is currently wanted
 * @param load starts a load; `update` replaces the value while the load is current, and the
 *   optional `cancel` runs when the load is superseded
 * @param errorText failure text reported when the load rejects
 * @param deps values that restart the load when they change
 * @param scope what the value depends on; a change restarts the load, and nothing loaded in another
 *   scope is returned. Without it no last value is kept
 * @returns the loaded value and the failure text, each undefined until set, and the last value
 *   loaded in this scope unless the current load failed
 */
function useCatalog<T>(
  active: boolean,
  load: (update: (value: T) => void) => { result: Promise<T>; cancel?: () => void },
  errorText: string,
  deps: readonly unknown[],
  scope?: string,
): { value: T | undefined; previous: T | undefined; error: string | undefined } {
  const [result, setResult] = useState<{ scope?: string; value?: T; error?: string }>();
  const [last, setLast] = useState<{ scope: string; value: T }>();

  useEffect(() => {
    // Clear the previous result so a stale catalog never shows for a new load.
    setResult(undefined);
    if (!active) {
      return;
    }

    // Start the load and ignore its outcome once this effect is cleaned up.
    let current = true;
    let updated: T | undefined;
    const keep = (next: T) => {
      setResult({ scope, value: next });
      if (scope !== undefined) {
        setLast({ scope, value: next });
      }
    };
    const request = load((next) => {
      if (current) {
        updated = next;
        keep(next);
      }
    });
    request.result
      .then((loaded) => {
        // An update can land before this callback runs; keep the newer value it set.
        if (current) {
          keep(updated ?? loaded);
        }
      })
      .catch(() => {
        if (current) {
          setResult({ scope, error: errorText });
        }
      });

    return () => {
      current = false;
      request.cancel?.();
    };
    // `load` is recreated every render; `deps` names what truly restarts it.
  }, [active, errorText, scope, ...deps]);

  // The effect clears an old result only after a render, so a scope change must hide it here.
  const current = result?.scope === scope ? result : undefined;
  const previous =
    current?.error === undefined && last !== undefined && last.scope === scope
      ? last.value
      : undefined;

  return { value: current?.value, previous, error: current?.error };
}

/** Inputs `paletteView` derives the visible palette from. */
interface PaletteViewInput {
  readonly trigger: ComposerTrigger;
  readonly slashOptions: readonly RpcAvailableSlashCommand[];
  readonly modelOptions: readonly ModelSummary[];
  readonly filter: ReadonlySet<string>;
  readonly issueCatalog: IssueCatalog | undefined;
  readonly mentionOptions: readonly string[];
  readonly workspaceFolders: readonly string[] | undefined;
  readonly availableCommands: readonly RpcAvailableSlashCommand[];
  readonly collapsedSlashGroups: ReadonlySet<SlashCommandSource>;
  readonly collapsedModelGroups: ReadonlySet<string>;
  readonly collapsedIssueGroups: ReadonlySet<IssuePaletteGroup["id"]>;
  readonly mentionError: string | undefined;
  readonly modelError: string | undefined;
  readonly issueError: string | undefined;
  readonly isMentionLoading: boolean;
  readonly isIssueLoading: boolean;
}

/** What the palette shows for the active trigger. */
interface PaletteView {
  readonly slashGroups: readonly SlashPaletteGroup[];
  readonly modelGroups: readonly ModelPaletteGroup[];
  readonly issueGroups: readonly IssuePaletteGroup[];
  readonly activeOptions: readonly PaletteOption[];
  readonly paletteError: string | undefined;
  readonly isLoading: boolean;
  readonly hasPaletteContent: boolean;
}

/**
 * Derives groups, selectable options, error text, and emptiness for the active trigger.
 *
 * @param input trigger, loaded catalogs, collapsed groups, and catalog errors
 * @returns the palette content to render
 */
function paletteView(input: PaletteViewInput): PaletteView {
  const { trigger, collapsedSlashGroups, collapsedModelGroups, collapsedIssueGroups } = input;
  // Groups exist only for the trigger kind that owns them.
  const slashGroups = trigger?.kind === "slash" ? groupSlashCommands(input.slashOptions) : [];
  const modelGroups =
    trigger?.kind === "model" ? groupModelOptions(input.modelOptions, trigger.query) : [];
  const isFiltered = input.filter.size > 0;
  const issueGroups =
    trigger?.kind === "issue" && input.issueCatalog
      ? groupIssueOptions(input.issueCatalog, trigger.query).filter(
          (group) => !isFiltered || input.filter.has(group.id),
        )
      : [];
  const groups = { slashGroups, modelGroups, issueGroups };

  // Options, error, and emptiness follow the trigger kind; collapsed groups hide their options.
  switch (trigger?.kind) {
    case "mention": {
      const activeOptions = mentionPaletteOptions(input.mentionOptions, input.workspaceFolders);
      const isLoading = input.isMentionLoading && activeOptions.length === 0;

      return {
        ...groups,
        activeOptions,
        paletteError: input.mentionError,
        isLoading,
        hasPaletteContent:
          activeOptions.length > 0 || isLoading || input.mentionError !== undefined,
      };
    }
    case "argument": {
      const activeOptions = subcommandOptions(
        input.availableCommands,
        trigger.command,
        trigger.query,
      );

      return {
        ...groups,
        activeOptions,
        paletteError: undefined,
        isLoading: false,
        hasPaletteContent: activeOptions.length > 0,
      };
    }
    case "issue": {
      const activeOptions = issueGroups.flatMap((group) =>
        collapsedIssueGroups.has(group.id) ? [] : group.options,
      );
      const paletteError = input.issueError ?? input.issueCatalog?.warning;
      const isLoading = input.isIssueLoading && issueGroups.length === 0;

      return {
        ...groups,
        activeOptions,
        paletteError,
        isLoading,
        hasPaletteContent:
          issueGroups.length > 0 || isFiltered || isLoading || paletteError !== undefined,
      };
    }
    case "model": {
      const activeOptions = modelGroups.flatMap((group) =>
        collapsedModelGroups.has(group.provider) ? [] : group.options,
      );

      return {
        ...groups,
        activeOptions,
        paletteError: input.modelError,
        isLoading: false,
        // A filter that leaves no row keeps the palette open, so it can be turned off again.
        hasPaletteContent: modelGroups.length > 0 || isFiltered || input.modelError !== undefined,
      };
    }
    default: {
      const activeOptions = slashGroups.flatMap((group) =>
        collapsedSlashGroups.has(group.source) ? [] : group.options,
      );

      return {
        ...groups,
        activeOptions,
        paletteError: undefined,
        isLoading: false,
        hasPaletteContent: slashGroups.length > 0 || (trigger !== undefined && isFiltered),
      };
    }
  }
}

/**
 * Manages trigger detection, catalogs, selection, and keyboard behavior for
 * the composer's inline completion palette.
 *
 * @param store the host store used to fetch catalogs and select models
 * @param availableCommands slash commands available from the host
 * @param text current composer text
 * @param setText updates the composer text
 * @param inputRef message box that owns the palette and cursor
 * @param allowModelPicker whether `$` opens the model palette
 * @returns palette state and actions for the composer UI
 */
export function useCompletionPalette(
  store: HostStore,
  availableCommands: readonly RpcAvailableSlashCommand[],
  text: string,
  setText: Dispatch<SetStateAction<string>>,
  inputRef: RefObject<MessageInputHandle | null>,
  allowModelPicker = true,
): CompletionPaletteState {
  const [trigger, setTrigger] = useState<ComposerTrigger>(undefined);
  // The row the arrow keys moved to; until then the default row is highlighted.
  const [selectedIndex, setSelectedIndex] = useState<number>();
  // The `@` or `#` row the user moved to, by its unique reference, so rows that load later cannot
  // move the selection.
  const [chosenValue, setChosenValue] = useState<string>();
  const [collapsedSlashGroups, setCollapsedSlashGroups] = useState<ReadonlySet<SlashCommandSource>>(
    new Set(),
  );
  const [collapsedModelGroups, setCollapsedModelGroups] = useState<ReadonlySet<string>>(new Set());
  const [collapsedIssueGroups, setCollapsedIssueGroups] = useState<
    ReadonlySet<IssuePaletteGroup["id"]>
  >(new Set());
  const [pickedCategories, setPickedCategories] = useState<ReadonlySet<string>>(new Set());
  const paletteRef = useRef<HTMLDivElement>(null);
  const thinkingStepRef = useRef<((delta: number) => void) | null>(null);
  // The trigger closed with Escape stays closed while the user keeps typing its token. It
  // remembers the draft it was made in, so a draft replaced by sending or restoring drops it.
  const dismissedRef = useRef<
    Pick<Exclude<ComposerTrigger, undefined>, "kind" | "start"> & { text: string }
  >(undefined);
  // Workspace roots keep labels distinct without changing mention values.
  const snapshot = useHostSnapshot(store, COMPLETION_PALETTE_FIELDS);
  const workspaceFolders = snapshot?.workspaceFolders;
  // Text before the `/` limits the list to skills, the only commands omp runs there.
  const offeredCommands =
    trigger?.kind === "slash"
      ? availableCommands.filter((command) => !trigger.isSkillOnly || command.source === "skill")
      : [];
  const mentionStart = trigger?.kind === "mention" ? trigger.start : undefined;
  const mentionQuery = trigger?.kind === "mention" ? trigger.query : "";
  // One catalog load per active @ token; typing filters its snapshot locally. The files of the
  // last load show meanwhile, as long as paths still resolve against the same folders.
  const mentions = useCatalog(
    trigger?.kind === "mention",
    () => {
      const request = store.requestMentions();

      return { result: request.catalog, cancel: request.cancel };
    },
    l10n.t("Couldn’t load files."),
    [trigger?.kind, mentionStart, store],
    JSON.stringify([snapshot?.workingFolder, workspaceFolders]),
  );
  const mentionCatalog = mentions.value ?? mentions.previous;
  const mentionOptions = useMemo(
    () =>
      trigger?.kind === "mention" && mentionCatalog
        ? searchFiles(mentionCatalog.paths, mentionQuery, mentionCatalog.maxResults)
        : [],
    [mentionCatalog, mentionQuery, trigger?.kind],
  );
  // The model catalog is static for one active $ selector; fetch it once,
  // then filter locally as the user types.
  const { value: loadedModels, error: modelError } = useCatalog<readonly ModelSummary[]>(
    trigger?.kind === "model",
    () => ({ result: store.requestModels() }),
    l10n.t("Couldn’t load models."),
    [trigger?.kind, store],
  );
  const allModels = loadedModels ?? NO_MODELS;
  // One issue catalog load per active # token; later pages extend it and typing filters it locally.
  // The active file decides the repository, so a list shows only while that file is the same.
  // The fresh first page replaces the whole last list, so older rows leave until their page arrives.
  const issues = useCatalog<IssueCatalog>(
    trigger?.kind === "issue",
    (update) => {
      const request = store.requestIssues(update);

      return { result: request.catalog, cancel: request.cancel };
    },
    l10n.t("Couldn’t load GitHub issues."),
    [trigger?.kind, trigger?.start, store],
    JSON.stringify([snapshot?.workingFolder, workspaceFolders, snapshot?.activeFile]),
  );
  // An old warning may be solved by now, so it is never shown again before the new answer.
  const issueCatalog =
    issues.value ?? (issues.previous?.warning === undefined ? issues.previous : undefined);

  // The categories come from the whole list, so the icons stay while the user types.
  const categories =
    trigger?.kind === "model"
      ? modelCategories(allModels)
      : trigger?.kind === "issue" && issueCatalog
        ? issueCategories(issueCatalog)
        : slashCategories(offeredCommands);

  // A choice counts only while its icon shows, because a list that loads again can drop a category
  // and the user could not turn it off.
  const filter = new Set(categories.map(({ id }) => id).filter((id) => pickedCategories.has(id)));
  const slashOptions =
    trigger?.kind === "slash"
      ? offeredCommands.filter(
          (command) =>
            (filter.size === 0 || filter.has(command.source)) &&
            command.name.toLowerCase().includes(trigger.query.toLowerCase()),
        )
      : [];
  const modelOptions =
    filter.size === 0 ? allModels : allModels.filter((model) => filter.has(model.provider));

  useEffect(() => {
    setSelectedIndex(undefined);
    setChosenValue(undefined);
  }, [trigger]);

  // Filters by one more or one less category, starting again from the default row.
  const toggleFilter = useCallback((id: string) => {
    setPickedCategories((previous) => toggled(previous, id));
    setSelectedIndex(undefined);
    setChosenValue(undefined);
  }, []);

  // Applies an edit and re-detects the trigger at the resulting cursor.
  const applyText = useCallback(
    (nextText: string, cursor: number, isAfterReference = false) => {
      setText(nextText);
      const detected = isAfterReference ? undefined : detectTrigger(nextText, cursor);

      // The dismissal holds only for the same token of the same draft; any other edit clears it.
      const dismissed = dismissedRef.current;
      const isDismissed =
        detected !== undefined &&
        dismissed?.text === text &&
        detected.kind === dismissed.kind &&
        detected.start === dismissed.start;
      dismissedRef.current = isDismissed ? { ...dismissed, text: nextText } : undefined;

      // An argument opens the palette only while a subcommand still matches it, so free text stays plain.
      const isBlocked =
        isDismissed ||
        (detected?.kind === "model" && !allowModelPicker) ||
        (detected?.kind === "argument" &&
          subcommandOptions(availableCommands, detected.command, detected.query).length === 0);
      setTrigger(isBlocked ? undefined : detected);
    },
    [setText, text, allowModelPicker, availableCommands],
  );

  // Replaces the active trigger with the chosen option's replacement text and returns focus to the input.
  const pickOption = useCallback(
    (replacement: string) => {
      if (!trigger) {
        return;
      }
      inputRef.current?.edit({
        from: trigger.start,
        to: trigger.end,
        insert: replacement,
        caret: trigger.start + replacement.length,
      });
      // The edit can look like a new search, such as a picked `/command`, so the palette closes after it.
      setTrigger(undefined);
      inputRef.current?.focus();
    },
    [inputRef, trigger],
  );

  const {
    slashGroups,
    modelGroups,
    issueGroups,
    activeOptions,
    paletteError,
    isLoading,
    hasPaletteContent,
  } = paletteView({
    trigger,
    slashOptions,
    modelOptions,
    filter,
    issueCatalog,
    mentionOptions,
    workspaceFolders,
    availableCommands,
    collapsedSlashGroups,
    collapsedModelGroups,
    collapsedIssueGroups,
    mentionError: mentions.error,
    modelError,
    issueError: issues.error,
    isMentionLoading: mentions.value === undefined && mentions.error === undefined,
    isIssueLoading: issues.value === undefined && issues.error === undefined,
  });
  // The model list starts from the current model, and every search from its best match.
  const defaultIndex =
    trigger?.kind === "model" && !trigger.query
      ? Math.max(
          0,
          currentModelIndex(
            activeOptions.map((option) => option.model),
            snapshot?.sessionState,
          ),
        )
      : 0;

  // Follow the row the user moved to; until then, or once it is gone, use the row position.
  const chosenIndex = activeOptions.findIndex((option) => option.value === chosenValue);
  const selectedClamped =
    chosenIndex >= 0
      ? chosenIndex
      : Math.min(selectedIndex ?? defaultIndex, Math.max(0, activeOptions.length - 1));
  const thinking = useModelThinking(
    store,
    snapshot?.sessionState,
    activeOptions[selectedClamped]?.model,
  );
  const { switchTo, clearPending } = thinking;

  // A filter and an unused thinking level last for one search: the next trigger starts afresh.
  useEffect(() => {
    setPickedCategories(new Set());
    clearPending();
  }, [trigger?.kind, trigger?.start, clearPending]);

  // Removes the $ selector and switches the model without sending a prompt.
  const pickModel = useCallback(
    (model: ModelSummary) => {
      if (!trigger) {
        return;
      }
      pickOption("");
      switchTo(model);
    },
    [pickOption, switchTo, trigger],
  );
  const focusInput = useCallback(() => inputRef.current?.focus(), [inputRef]);
  // Keep the selected row, and its group header when it opens the group, visible in the palette.
  useEffect(() => {
    revealOption(paletteRef.current?.querySelector(`[aria-selected="true"]`));
  }, [selectedClamped]);

  const onPaletteKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>): boolean => {
      // Leave search mode before Escape can stop the current turn, so the token stays plain text.
      if (event.key === "Escape" && trigger) {
        event.preventDefault();
        event.stopPropagation();
        dismissedRef.current = { kind: trigger.kind, start: trigger.start, text };
        setTrigger(undefined);

        return true;
      }

      // Right after `$` there is no search text to move through, so the arrows move the slider.
      if (
        trigger?.kind === "model" &&
        !trigger.query &&
        thinkingStepRef.current &&
        (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
        !(event.shiftKey || event.ctrlKey || event.altKey || event.metaKey)
      ) {
        event.preventDefault();
        thinkingStepRef.current(event.key === "ArrowRight" ? 1 : -1);

        return true;
      }

      // Navigate and select only when the palette has selectable options.
      if (trigger && activeOptions.length > 0) {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const step = event.key === "ArrowDown" ? 1 : -1;
          const next = (selectedClamped + step + activeOptions.length) % activeOptions.length;
          setSelectedIndex(next);
          setChosenValue(
            trigger.kind === "issue" || trigger.kind === "mention"
              ? activeOptions[next]?.value
              : undefined,
          );

          return true;
        }
        if (event.key === "Tab" || event.key === "Enter") {
          event.preventDefault();
          const chosen = activeOptions[selectedClamped];
          if (chosen) {
            if (chosen.model) {
              pickModel(chosen.model);
            } else {
              pickOption(paletteReplacement(trigger.kind, chosen.value));
            }
          }

          return true;
        }
      }

      // With every match filtered out, Enter must not send the unfinished search as a message.
      if (trigger && filter.size > 0 && (event.key === "Tab" || event.key === "Enter")) {
        event.preventDefault();

        return true;
      }

      return false;
    },
    [activeOptions, filter, pickModel, pickOption, selectedClamped, text, trigger],
  );

  return {
    trigger,
    setTrigger,
    slashGroups,
    modelGroups,
    issueGroups,
    categories,
    filter,
    toggleFilter,
    activeOptions,
    paletteError,
    isLoading,
    hasPaletteContent,
    selectedClamped,
    collapsedSlashGroups,
    collapsedModelGroups,
    collapsedIssueGroups,
    setCollapsedSlashGroups,
    setCollapsedModelGroups,
    setCollapsedIssueGroups,
    paletteRef,
    applyText,
    pickOption,
    pickModel,
    thinking,
    thinkingStepRef,
    focusInput,
    onPaletteKeyDown,
  };
}
