// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useCallback, useState } from "react";
import { modelPresetsOf } from "../../../protocol/model-presets";
import type { RpcSessionState } from "../../../protocol/omp";
import type { ThinkingLevelSetting } from "../../../protocol/thinking";
import type { ModelSummary } from "../../../protocol/webview-messages";
import type { HostStore } from "../../state/store";
import { sessionThinkingLevels } from "../helpers/thinking-level";

/** What the thinking slider shows and does for the highlighted model. */
export interface ModelThinking {
  // The model the slider belongs to, as `provider/id`; undefined when there is none.
  readonly model: string | undefined;
  // Levels the model can select, Auto included; empty when it has none.
  readonly levels: readonly string[];
  // The manual level in use, or the one the model would start with.
  readonly level: string | undefined;
  // Whether Auto is on for the model.
  readonly isAuto: boolean;
  // Sets the level at once for the current model, or keeps it until another one is picked.
  readonly onSelect: (level: ThinkingLevelSetting) => void;
  // Switches to a model, together with the level chosen for it.
  readonly switchTo: (model: ModelSummary) => void;
  // Forgets a level chosen for a model that was not picked.
  readonly clearPending: () => void;
}

/**
 * Finds the current model in a list. The provider counts too, because several can serve one id.
 *
 * @param models the listed models
 * @param sessionState omp's own session state, when a session exists
 * @returns the position of the current model, or -1 when it is not listed
 */
function currentModelIndex(
  models: readonly (ModelSummary | undefined)[],
  sessionState: RpcSessionState | undefined,
): number {
  const current = sessionState?.model;

  return current
    ? models.findIndex((model) => model?.id === current.id && model.provider === current.provider)
    : -1;
}

/**
 * Finds the row a model list highlights before the arrow keys move: the current model, or the
 * first match while searching. Switching a preset can also change the one new sessions start on,
 * so a preset is highlighted only when the user asked for one and no model is listed.
 *
 * @param rows the visible rows, each a model or a preset
 * @param sessionState omp's own session state, when a session exists
 * @param query the typed search
 * @param canStartOnPreset whether the user's search or filter leaves only presets
 * @returns the position of the row, or -1 to highlight none
 */
export function defaultModelRow(
  rows: readonly { readonly model?: ModelSummary; readonly preset?: string }[],
  sessionState: RpcSessionState | undefined,
  query: string,
  canStartOnPreset: boolean,
): number {
  // Only an empty search starts from what is in use.
  if (!query) {
    const current = currentModelIndex(
      rows.map(({ model }) => model),
      sessionState,
    );
    if (current >= 0) {
      return current;
    }
  }

  const firstModel = rows.findIndex(({ model }) => model !== undefined);
  if (firstModel >= 0 || !canStartOnPreset || rows.length === 0) {
    return firstModel;
  }
  const active = query ? undefined : modelPresetsOf(sessionState).active;

  return Math.max(
    0,
    rows.findIndex(({ preset }) => preset === active),
  );
}

/**
 * Ties the thinking slider of a model list to the highlighted model. The current model
 * changes its level at once; for any other model the level waits until it is picked.
 *
 * @param store sends the chosen model and level to the host
 * @param sessionState omp's own session state, when a session exists
 * @param highlighted the highlighted model; without one the slider stays with the current model
 * @returns the slider's state and the actions of the list
 */
export function useModelThinking(
  store: HostStore,
  sessionState: RpcSessionState | undefined,
  highlighted: ModelSummary | undefined,
): ModelThinking {
  // A level chosen for a model that is not the current one yet.
  const [pending, setPending] = useState<{ model: string; level: ThinkingLevelSetting }>();
  const current = sessionState?.model;
  const currentName = current ? `${current.provider}/${current.id}` : undefined;
  const model = highlighted ? `${highlighted.provider}/${highlighted.id}` : currentName;
  const isCurrent = model === currentName;
  const levels = isCurrent
    ? sessionThinkingLevels(sessionState)
    : (highlighted?.thinkingLevels ?? []);

  // Another model takes over the session's level when it has it, else the one omp maps it to.
  const pendingLevel = pending?.model === model ? pending?.level : undefined;
  const isAuto =
    levels.includes("auto") && (pendingLevel ?? sessionState?.configuredThinkingLevel) === "auto";
  const level = [pendingLevel, sessionState?.thinkingLevel, highlighted?.thinkingLevel].find(
    (candidate) => candidate !== undefined && candidate !== "auto" && levels.includes(candidate),
  );

  const onSelect = (chosen: ThinkingLevelSetting) => {
    if (isCurrent) {
      store.sendIntent({ kind: "setThinkingLevel", level: chosen });
    } else if (model) {
      setPending({ model, level: chosen });
    }
  };

  // The current model is not sent again, because omp would record it as a change of model.
  const switchTo = useCallback(
    (picked: ModelSummary) => {
      const name = `${picked.provider}/${picked.id}`;
      if (name === currentName) {
        return;
      }
      store.sendIntent({
        kind: "setModel",
        provider: picked.provider,
        modelId: picked.id,
        ...(pending?.model === name ? { thinkingLevel: pending.level } : {}),
      });
    },
    [store, currentName, pending],
  );
  const clearPending = useCallback(() => setPending(undefined), []);

  return { model, levels, level, isAuto, onSelect, switchTo, clearPending };
}
