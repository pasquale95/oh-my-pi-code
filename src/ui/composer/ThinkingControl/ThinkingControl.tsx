// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { RpcSessionState } from "../../../protocol/omp";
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
}: {
  sessionState: RpcSessionState | undefined;
  store: HostStore;
  disabled?: boolean;
  isOpen: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onClose: () => void;
}): ReactNode {
  // The CLI echoes a concrete effort for Auto, so retain the local selection.
  const model = sessionState?.model;
  const thinking = sessionState?.thinkingLevel;
  const hasEfforts = Boolean(model?.thinking);
  const [isAutoThinking, setIsAutoThinking] = useState(false);
  // A shortcut-opened popover leaves focus in the composer.
  const [openedByShortcut, setOpenedByShortcut] = useState(false);
  // Levels the shortcuts requested that the CLI has not echoed yet, oldest first.
  // Presses step from the newest, so they build on each other.
  const pendingLevels = useRef<string[]>([]);

  // The CLI answers requests in order, so an echo completes the oldest request
  // with that level and every request before it.
  useEffect(() => {
    const answered = pendingLevels.current.indexOf(thinking ?? "");
    if (answered >= 0) {
      pendingLevels.current.splice(0, answered + 1);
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
    setIsAutoThinking(false);
    pendingLevels.current = [];
  }, [modelKey]);

  // Apply a keyboard shortcut and show the popover so the change is visible. A
  // manual step ends Auto, and the ends of the scale stop the step.
  useEffect(
    () =>
      store.onThinkingShortcut((action) => {
        if (disabled || !hasEfforts) {
          return;
        }
        // An open popover toggles Auto itself, so its parked slider level is kept.
        if (isOpen) {
          if (action === "toggleAuto") {
            return;
          }
        } else {
          setOpenedByShortcut(true);
          onOpen();
        }
        const levels = thinkingLevels(model?.thinking?.efforts ?? []);
        const base = pendingLevels.current.at(-1) ?? thinking;
        const from = Math.max(
          levels.findIndex((level) => level.value === base),
          0,
        );

        // Turning Auto off keeps the level the popover would park on: the current one.
        if (action === "toggleAuto") {
          const level = isAutoThinking ? (levels[from]?.value ?? "off") : "auto";
          // Keeping the same level brings no echo, so nothing is left pending; Auto
          // echoes the judge's choice, so earlier requests no longer matter.
          if (!isAutoThinking) {
            pendingLevels.current = [];
          } else if (level !== thinking) {
            pendingLevels.current.push(level);
          }
          setIsAutoThinking(!isAutoThinking);
          store.sendIntent({ kind: "setThinkingLevel", level });
          return;
        }

        // Step one level and end Auto, unless the scale ends here.
        const next = levels[from + (action === "raise" ? 1 : -1)];
        if (!next) {
          return;
        }
        pendingLevels.current.push(next.value);
        setIsAutoThinking(false);
        store.sendIntent({ kind: "setThinkingLevel", level: next.value });
      }),
    [store, disabled, hasEfforts, isOpen, onOpen, model, thinking, isAutoThinking],
  );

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
          {isAutoThinking ? l10n.t("Auto") : thinking ? levelLabel(thinking) : l10n.t("Off")}
        </span>
      </button>
      {isOpen ? (
        <ThinkingPopover
          sessionState={sessionState}
          store={store}
          onClose={onClose}
          isAuto={isAutoThinking}
          onAutoChange={setIsAutoThinking}
          takeFocus={!openedByShortcut}
        />
      ) : null}
    </>
  );
}
