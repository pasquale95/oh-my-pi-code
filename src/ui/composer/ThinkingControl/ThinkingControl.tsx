// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { RpcSessionState } from "../../../protocol/omp";
import type { ThinkingLevelSetting } from "../../../protocol/thinking";
import type { HostStore } from "../../state/store";
import { ThinkingPopover, levelLabel, thinkingLevels } from "../ThinkingPopover/ThinkingPopover";

/**
 * Owns the effort chip and Auto selection across thinking popover visits.
 *
 * @param sessionState the CLI's current session state
 * @param store forwards thinking-level selections
 * @param disabled whether the thinking popover cannot be opened
 * @param isOpen whether the thinking popover is open
 * @param onToggle toggles the shared dock popover selection
 * @param onOpen opens the thinking popover as the shared dock selection
 * @param onClose closes the thinking popover
 * @param cycleRef optional ref receiving the circular effort shortcut handler
 * @returns the effort control and its open popover
 */
export function ThinkingControl({
  sessionState,
  store,
  disabled = false,
  isOpen,
  onToggle,
  onOpen,
  onClose,
  cycleRef,
}: {
  sessionState: RpcSessionState | undefined;
  store: HostStore;
  disabled?: boolean;
  isOpen: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onClose: () => void;
  cycleRef?: RefObject<(() => void) | null>;
}): ReactNode {
  // The CLI echoes a concrete effort for Auto, so retain the local selection.
  const model = sessionState?.model;
  const thinking = sessionState?.thinkingLevel as string | undefined;
  const hasEfforts = Boolean(model?.thinking);
  const [isAutoThinking, setIsAutoThinking] = useState(false);
  const isAutoRef = useRef(false);
  // A shortcut-opened popover leaves focus in the composer.
  const [openedByShortcut, setOpenedByShortcut] = useState(false);
  // Concrete levels requested that the CLI has not echoed yet, oldest first.
  // Rapid presses step from the newest, so they build on each other.
  const pendingLevels = useRef<ThinkingLevelSetting[]>([]);
  const [pendingLevel, setPendingLevel] = useState<ThinkingLevelSetting | undefined>(undefined);

  // The CLI answers requests in order, so an echo completes the oldest request
  // with that level and every request before it.
  useEffect(() => {
    const answered = pendingLevels.current.findIndex((level) => level === thinking);
    if (answered >= 0) {
      pendingLevels.current.splice(0, answered + 1);
      setPendingLevel(pendingLevels.current.at(-1));
    }
  }, [thinking]);

  // Auto survives popover dismissal and tab switches, but does not carry to another
  // model. A hidden tab runs this effect again when shown, so compare with the last model.
  const modelKey = `${model?.provider}/${model?.id}`;
  const lastModelKey = useRef(modelKey);
  useEffect(() => {
    if (lastModelKey.current === modelKey) {
      return;
    }
    lastModelKey.current = modelKey;
    isAutoRef.current = false;
    setIsAutoThinking(false);
    pendingLevels.current = [];
    setPendingLevel(undefined);
  }, [modelKey]);

  /**
   * Selects a manual effort or Auto, keeping optimistic state aligned before the CLI replies.
   *
   * @param level the chosen manual level or `"auto"`
   */
  const selectLevel = useCallback(
    (level: ThinkingLevelSetting) => {
      // Auto resolves to a provisional effort on the CLI, so drop earlier manual requests.
      if (level === "auto") {
        pendingLevels.current = [];
        setPendingLevel(undefined);
        isAutoRef.current = true;
        setIsAutoThinking(true);
        store.sendIntent({ kind: "setThinkingLevel", level: "auto" });

        return;
      }

      // Only queue a pending echo when the CLI needs to move from its reported level.
      if (pendingLevels.current.length > 0 || level !== thinking) {
        pendingLevels.current.push(level);
        setPendingLevel(level);
      } else {
        setPendingLevel(undefined);
      }
      isAutoRef.current = false;
      setIsAutoThinking(false);
      store.sendIntent({ kind: "setThinkingLevel", level });
    },
    [store, thinking],
  );

  // Register the circular effort shortcut: Off -> model efforts -> Auto -> Off,
  // opening the popover beside the composer so each step is visible.
  useEffect(() => {
    if (!cycleRef) {
      return;
    }
    cycleRef.current = () => {
      if (disabled || !hasEfforts) {
        return;
      }
      if (!isOpen) {
        setOpenedByShortcut(true);
        onOpen();
      }

      // Auto sits after max effort at the end of the cycle, so the next press wraps to Off.
      if (isAutoRef.current) {
        selectLevel("off");

        return;
      }

      // Advance one supported effort, or move to Auto once max effort is passed.
      const levels = thinkingLevels(model?.thinking?.efforts ?? []);
      const base = pendingLevels.current.at(-1) ?? thinking;
      const from = Math.max(
        levels.findIndex((level) => level.value === base),
        0,
      );
      const next = levels[from + 1];
      selectLevel(next ? next.value : "auto");
    };

    return () => {
      cycleRef.current = null;
    };
  }, [cycleRef, disabled, hasEfforts, isOpen, model, onOpen, selectLevel, thinking]);

  // Show the optimistic manual effort until the CLI echoes it back.
  const displayedLevel = pendingLevel ?? thinking;

  // Keep Auto state mounted while the popover owns its slider and focus.
  return (
    <>
      <button
        type="button"
        className="omp-effort"
        disabled={disabled || !hasEfforts}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        title={hasEfforts ? l10n.t("Thinking level") : l10n.t("This model has no thinking control")}
        onClick={() => {
          setOpenedByShortcut(false);
          onToggle();
        }}
      >
        <span className="omp-pill-divider" aria-hidden />
        <span className="omp-effort-label">
          {isAutoThinking
            ? l10n.t("Auto")
            : displayedLevel
              ? levelLabel(displayedLevel)
              : l10n.t("Off")}
        </span>
      </button>
      {isOpen ? (
        <ThinkingPopover
          efforts={model?.thinking?.efforts}
          activeLevel={displayedLevel}
          onSelectLevel={selectLevel}
          onClose={onClose}
          isAuto={isAutoThinking}
          takeFocus={!openedByShortcut}
        />
      ) : null}
    </>
  );
}
