// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { RpcSessionState } from "../../../protocol/omp";
import type { HostStore } from "../../state/store";
import { formatTokens } from "../ContextMeter/ContextMeter";
import { HoverCard, HoverRow } from "../HoverCard/HoverCard";
import { ModelChipLabel } from "../ModelChipLabel/ModelChipLabel";
import { ModelPopover } from "../ModelPopover/ModelPopover";
import { shortModelName } from "../helpers/vendor";

/**
 * Renders the provider and model chip, hover details and model picker.
 *
 * @param sessionState the CLI's current session state
 * @param store retrieves models and forwards the selected model
 * @param disabled whether the picker cannot be opened
 * @param isOpen whether the model picker is open
 * @param onToggle toggles the shared dock popover selection
 * @param onClose closes the model picker
 * @returns the model control and its open picker
 */
export function ModelControl({
  sessionState,
  store,
  disabled = false,
  isOpen,
  onToggle,
  onClose,
}: {
  sessionState: RpcSessionState | undefined;
  store: HostStore;
  disabled?: boolean;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
}): ReactNode {
  // Prefer the display name, but retain an identifier for custom models.
  const model = sessionState?.model;
  const modelName = model?.name || model?.id;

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
          onClick={onToggle}
        >
          <ModelChipLabel
            provider={model?.provider || undefined}
            modelName={modelName}
            label={modelName ? shortModelName(modelName) : l10n.t("Pick a model")}
          />
        </button>
      </HoverCard>
      {isOpen ? <ModelPopover sessionState={sessionState} store={store} onClose={onClose} /> : null}
    </>
  );
}
