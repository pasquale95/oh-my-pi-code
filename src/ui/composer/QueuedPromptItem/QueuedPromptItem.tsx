// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { QueuedPrompt } from "../../../protocol/host-state";
import { Icon } from "../../components/Icon/Icon";
import { ChipAction } from "../ChipAction/ChipAction";

interface QueuedPromptItemProps {
  // The queued follow-up this row presents.
  readonly item: QueuedPrompt;
  // Whether the host connection can accept steering right now.
  readonly isConnected: boolean;
  // Whether a loop repeats the next prompt that reaches the agent.
  readonly isLoopWaiting?: boolean;
  // Steers the queued prompt into the running turn; absent hides the button.
  readonly onSteer?: (id: string) => void;
  // Drops the queued prompt without sending it; absent hides the button.
  readonly onRemove?: (id: string) => void;
}

/**
 * Renders one queued prompt and the actions it offers.
 *
 * @param props queued prompt data and optional action callbacks
 * @returns the queued prompt row
 */
export function QueuedPromptItem({
  item,
  isConnected,
  isLoopWaiting,
  onSteer,
  onRemove,
}: QueuedPromptItemProps): ReactNode {
  // A slash command can run without reaching the agent, so only a message is sure to repeat.
  const isLoopPrompt = isLoopWaiting && !item.text.startsWith("/");
  const steerLabel = isLoopPrompt ? l10n.t("Use as loop prompt") : l10n.t("Steer now");

  return (
    <div className="omp-queue-row" role="listitem">
      <Icon name="reply" />
      <span className="omp-queue-text" title={item.text}>
        {item.text}
      </span>
      {onSteer ? (
        <button
          type="button"
          className="omp-queue-steer"
          disabled={!isConnected}
          onClick={() => onSteer(item.id)}
          aria-label={steerLabel}
          title={steerLabel}
        >
          <Icon name={isLoopPrompt ? "sync" : "debug-step-over"} />{" "}
          {isLoopPrompt ? steerLabel : l10n.t("Steer")}
        </button>
      ) : null}
      {onRemove ? (
        <ChipAction
          icon="close"
          onClick={() => onRemove(item.id)}
          aria-label={l10n.t("Remove from queue")}
          title={l10n.t("Remove from queue")}
        />
      ) : null}
    </div>
  );
}
