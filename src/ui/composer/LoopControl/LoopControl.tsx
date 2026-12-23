// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";
import { usePopover } from "../../components/hooks/use-popover";
import type { HostStore } from "../../state/store";
import { StatRow } from "../ContextStatsPopover/ContextStatsPopover";
import { useLoopLimit, type Loop } from "../hooks/use-loop-limit";

/**
 * Shows the loop's state, limit and condition, with a button that ends it.
 *
 * @param loop the loop omp reports
 * @param limit the name and value of what is left
 * @param store sends the command that ends the loop
 * @param onClose called on Escape, a click outside or once the loop is asked to end
 * @returns the loop popover
 */
function LoopPopover({
  loop,
  limit,
  store,
  onClose,
}: {
  loop: Loop;
  limit: { name: string; value: string };
  store: HostStore;
  onClose: () => void;
}): ReactNode {
  const { ref } = usePopover<HTMLDivElement>(onClose);

  return (
    <div
      ref={ref}
      className="omp-popover omp-popover-body omp-loop-popover"
      role="dialog"
      aria-label={l10n.t("Loop")}
      tabIndex={-1}
    >
      <div className="omp-control-header">
        <h2 className="omp-control-title">
          <Icon name="sync" />
          {l10n.t("Loop")}
        </h2>
        <span className="omp-control-value">
          {loop.state === "running"
            ? l10n.t("Running")
            : loop.state === "paused"
              ? l10n.t("Paused")
              : l10n.t("Needs a prompt")}
        </span>
        <button
          type="button"
          className="omp-secondary-button omp-stop-button"
          onClick={() => {
            store.sendIntent({ kind: "prompt", text: "/loop off" }, { echo: false });
            onClose();
          }}
        >
          <Icon name="debug-stop" />
          {l10n.t("End loop")}
        </button>
      </div>

      <StatRow icon="dashboard" label={limit.name} value={limit.value} />
      {loop.condition ? (
        <StatRow
          icon="terminal"
          label={
            loop.condition.until ? l10n.t("Until this succeeds") : l10n.t("While this succeeds")
          }
          value={<code>{loop.condition.command}</code>}
        />
      ) : null}

      {/* Without a prompt of its own, the loop takes the next one that reaches the agent. */}
      {loop.state === "running" ? null : (
        <p className="omp-loop-note">
          {loop.limit
            ? l10n.t("Your next prompt runs once, then repeats with what is left.")
            : l10n.t("Your next prompt repeats until you stop the loop.")}
        </p>
      )}
      {/* Continuing sends no prompt, so omp leaves the loop paused. */}
      {loop.state === "paused" ? (
        <p className="omp-loop-note">
          {l10n.t("Continuing the stopped turn does not restart the loop.")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Keeps the loop's dock button and its popover together. The dock shows the
 * control only while a loop is on. While the loop has no prompt, the button says
 * so, because that text stays visible as the user types.
 *
 * @param loop the loop omp reports
 * @param store sends the command that ends the loop
 * @param isOpen whether the dock's shared popover state selects the loop
 * @param onToggle toggles the loop popover while closing any other dock popover
 * @param onClose dismisses the popover on Escape or a click outside
 * @returns the loop button and, while open, its popover without a layout wrapper
 */
export function LoopControl({
  loop,
  store,
  isOpen,
  onToggle,
  onClose,
}: {
  loop: Loop;
  store: HostStore;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
}): ReactNode {
  // The button is short; its label says the same in words.
  const limit = useLoopLimit(loop);
  const isRunning = loop.state === "running";
  const label = isRunning
    ? l10n.t("Loop running. {0}: {1}", limit.name, limit.value)
    : loop.state === "paused"
      ? l10n.t("Loop paused: your next prompt becomes the loop prompt")
      : l10n.t("Loop on: your next prompt repeats after each turn");

  return (
    <>
      <button
        type="button"
        className="omp-dock-chip omp-loop-chip"
        data-needs-prompt={!isRunning || undefined}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={onToggle}
      >
        {/* The icon also turns between turns, when the chat looks idle but the loop goes on. */}
        <Icon name="sync" spin={isRunning} />
        <span className="omp-loop-chip-label" aria-hidden>
          {isRunning ? limit.short : l10n.t("needs prompt")}
        </span>
      </button>
      {isOpen ? <LoopPopover loop={loop} limit={limit} store={store} onClose={onClose} /> : null}
    </>
  );
}
