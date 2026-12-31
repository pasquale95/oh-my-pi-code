// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useState, type ReactNode, type RefObject } from "react";
import type { RpcSessionState } from "../../../protocol/omp";
import { formatTokens } from "../../helpers/format";
import type { HostStore } from "../../state/store";
import { HoverCard, HoverRow } from "../HoverCard/HoverCard";
import { ModelChipLabel } from "../ModelChipLabel/ModelChipLabel";
import { ModelPopover } from "../ModelPopover/ModelPopover";
import { levelLabel, sessionThinkingLevels } from "../helpers/thinking-level";
import { shortModelName } from "../helpers/vendor";

/**
 * Renders the chip with the provider, model and thinking level, its hover details and the
 * model picker, which holds the thinking slider too. The level comes from the CLI's session
 * state, so the chip shows what omp reports and never a local guess.
 *
 * @param sessionState the CLI's current session state
 * @param store retrieves models and forwards the selected model
 * @param disabled whether the picker cannot be opened
 * @param isOpen whether the model picker is open
 * @param onToggle toggles the shared dock popover selection
 * @param onOpen opens the model picker as the shared dock selection
 * @param onClose closes the model picker
 * @param cycleRef optional ref receiving the thinking-cycle shortcut handler
 * @returns the model control and its open picker
 */
export function ModelControl({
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
  // Prefer the display name, but retain an identifier for custom models.
  const model = sessionState?.model;
  const modelName = model?.name || model?.id;
  // While Auto is on, the effective level is its choice and the configured one says Auto.
  const hasThinking = sessionThinkingLevels(sessionState).length > 0;
  const level =
    sessionState?.configuredThinkingLevel === "auto"
      ? "auto"
      : (sessionState?.thinkingLevel ?? "off");
  // A picker opened by the shortcut leaves the focus in the message box.
  const [openedByShortcut, setOpenedByShortcut] = useState(false);

  // Register the Shift+Tab handler: omp cycles the level itself, and the picker's slider shows it.
  useEffect(() => {
    if (!cycleRef) {
      return;
    }
    cycleRef.current = () => {
      if (disabled || !hasThinking) {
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
  }, [cycleRef, disabled, hasThinking, isOpen, onOpen, store]);

  // Keep the chip mounted while the picker owns its temporary search state.
  return (
    <>
      <HoverCard
        align="left"
        card={
          model ? (
            <>
              <HoverRow label={l10n.t("Model")} value={modelName} />
              <HoverRow label={l10n.t("Provider")} value={model.provider || "—"} />
              <HoverRow
                label={l10n.t("Context")}
                value={model.contextWindow ? formatTokens(model.contextWindow) : "—"}
              />
              <HoverRow
                label={l10n.t("Reasoning")}
                value={model.reasoning ? l10n.t("Enabled") : l10n.t("Disabled")}
              />
              <HoverRow
                label={l10n.t("Input / Output")}
                value={
                  model.cost
                    ? l10n.t(
                        "${0} / ${1} per 1M",
                        model.cost.input.toFixed(2),
                        model.cost.output.toFixed(2),
                      )
                    : "—"
                }
              />
            </>
          ) : (
            <div className="omp-hover-footer">{l10n.t("Pick a model to start")}</div>
          )
        }
      >
        <button
          type="button"
          className="omp-pill"
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          disabled={disabled}
          onClick={() => {
            setOpenedByShortcut(false);
            onToggle();
          }}
        >
          <ModelChipLabel
            provider={model?.provider || undefined}
            modelName={modelName}
            label={modelName ? shortModelName(modelName) : l10n.t("Pick a model")}
          />
          {model ? (
            <span
              className="omp-effort"
              title={
                hasThinking
                  ? l10n.t("Thinking level")
                  : l10n.t("This model has no thinking control")
              }
            >
              <span className="omp-pill-divider" aria-hidden />
              <span className="omp-effort-label">{levelLabel(level)}</span>
            </span>
          ) : null}
        </button>
      </HoverCard>
      {isOpen ? (
        <ModelPopover
          sessionState={sessionState}
          store={store}
          onClose={onClose}
          takeFocus={!openedByShortcut}
        />
      ) : null}
    </>
  );
}
