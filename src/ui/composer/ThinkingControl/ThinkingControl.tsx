// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useMemo, useState, type ReactNode, type RefObject } from "react";
import type { RpcSessionState } from "../../../protocol/omp";
import type { ThinkingLevelSetting } from "../../../protocol/thinking";
import type { HostStore } from "../../state/store";
import { ThinkingPopover, levelLabel } from "../ThinkingPopover/ThinkingPopover";

/**
 * Owns the effort chip and its popover. The level, Auto and the selectable efforts all come
 * from the CLI's session state, so the chip shows what omp reports and never a local guess.
 *
 * @param sessionState the CLI's current session state
 * @param store forwards thinking-level selections
 * @param disabled whether the thinking popover cannot be opened
 * @param isOpen whether the thinking popover is open
 * @param onToggle toggles the shared dock popover selection
 * @param onOpen opens the thinking popover as the shared dock selection
 * @param onClose closes the thinking popover
 * @param cycleRef optional ref receiving the thinking-cycle shortcut handler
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
  // The effective level is the judge's choice while Auto is on; the configured one says Auto.
  const model = sessionState?.model;
  const thinking = sessionState?.thinkingLevel;
  const isAutoThinking = sessionState?.configuredThinkingLevel === "auto";
  // The CLI's selector list is the authority: a reasoning model with only Off and Auto still
  // cycles. Older states without the list fall back to the model's effort metadata.
  const selectors = sessionState?.thinkingLevels;
  const hasEfforts = selectors ? selectors.length > 0 : Boolean(model?.thinking);
  // A shortcut-opened popover leaves focus in the composer.
  const [openedByShortcut, setOpenedByShortcut] = useState(false);

  // The CLI's selectable list drops efforts above the model's ceiling, and Off for a model that
  // always thinks. Auto is drawn by the switch, so everything else goes on the scale.
  const modelEfforts = model?.thinking?.efforts;
  const efforts = useMemo(
    () => selectors?.filter((level) => level !== "auto") ?? ["off", ...(modelEfforts ?? [])],
    [selectors, modelEfforts],
  );

  // Register the Shift+Tab handler: omp cycles the level itself, and the popover shows it.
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
      store.sendIntent({ kind: "cycleThinkingLevel" });
    };

    return () => {
      cycleRef.current = null;
    };
  }, [cycleRef, disabled, hasEfforts, isOpen, onOpen, store]);

  /**
   * Forwards a level picked in the popover to the CLI.
   *
   * @param level the chosen manual level or `"auto"`
   */
  const selectLevel = (level: ThinkingLevelSetting) => {
    store.sendIntent({ kind: "setThinkingLevel", level });
  };

  // Render the chip and, while open, the popover.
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
          efforts={efforts}
          activeLevel={thinking}
          onSelectLevel={selectLevel}
          onClose={onClose}
          isAuto={isAutoThinking}
          takeFocus={!openedByShortcut}
        />
      ) : null}
    </>
  );
}
