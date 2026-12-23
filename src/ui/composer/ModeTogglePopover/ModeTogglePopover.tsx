// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, type ReactNode } from "react";
import type { ModeToggleId } from "../../../protocol/host-state";
import type { RpcSessionState } from "../../../protocol/omp";
import { Icon } from "../../components/Icon/Icon";
import { usePopover } from "../../components/hooks/use-popover";
import type { HostStore } from "../../state/store";
import { FixedModel } from "../FixedModel/FixedModel";
import { useLoopLimit, type Loop } from "../hooks/use-loop-limit";

/**
 * One configured advisor as omp reports it in the session state.
 */
type AdvisorInfo = RpcSessionState["advisors"][number];

/**
 * Names an advisor status that keeps the advisor from reviewing.
 *
 * @param status the status omp reports
 * @returns the status in words, or undefined while the advisor runs
 */
function advisorStatusLabel(status: AdvisorInfo["status"]): string | undefined {
  switch (status) {
    case "running":
      return undefined;
    case "no_model":
      return l10n.t("No model");
    case "paused":
      return l10n.t("Paused");
    case "quota_exhausted":
      return l10n.t("Quota exhausted");
    case "error":
      return l10n.t("Error");
  }
}

/**
 * Shows the model an advisor reviews with, and why it cannot review when it cannot.
 *
 * @param advisor the advisor omp reports
 * @param store looks up the model's display name in omp's catalog
 * @returns the model card and status word, whichever apply
 */
function AdvisorModel({ advisor, store }: { advisor: AdvisorInfo; store: HostStore }): ReactNode {
  const status = advisorStatusLabel(advisor.status);

  return (
    <>
      {advisor.model ? (
        <FixedModel catalog={store} model={`${advisor.model.provider}/${advisor.model.id}`} />
      ) : null}
      {status ? <span className="omp-advisor-status">{status}</span> : null}
    </>
  );
}

/**
 * Says what the loop does and how much of it is left, in place of the mode's description.
 *
 * @param loop the loop omp reports
 * @returns the loop's state in words
 */
function LoopStatus({ loop }: { loop: Loop }): ReactNode {
  const limit = useLoopLimit(loop);
  if (loop.state === "running") {
    return l10n.t("{0}: {1}", limit.name, limit.value);
  }

  return loop.state === "paused"
    ? l10n.t("Paused, needs a prompt. {0}: {1}", limit.name, limit.value)
    : l10n.t("Needs a prompt. {0}: {1}", limit.name, limit.value);
}

/**
 * Builds the catalog of every tracked toggle, in a fixed display order —
 * independent of which ones happen to be on, so the popover always lists
 * all tracked toggles (unlike the dock chip, which only shows what's active).
 *
 * @returns one entry per tracked toggle, in display order
 */
export function modeToggleDefs(): ReadonlyArray<{
  id: ModeToggleId;
  label: string;
  description: string;
  icon: string;
  command: string;
}> {
  return [
    {
      id: "plan",
      label: l10n.t("Plan"),
      description: l10n.t(
        "The agent explores and writes a plan for your approval before it edits.",
      ),
      icon: "checklist",
      command: "plan",
    },
    {
      id: "advisor",
      label: l10n.t("Advisor"),
      description: l10n.t("A second model reviews each turn and injects notes."),
      icon: "comment-discussion",
      command: "advisor",
    },
    {
      id: "fast",
      label: l10n.t("Fast"),
      description: l10n.t("Requests the provider's priority/speed service tier."),
      icon: "zap",
      command: "fast",
    },
    {
      id: "extendedContext",
      label: l10n.t("Extended context"),
      description: l10n.t("Uses premium long-context windows for this session."),
      icon: "screen-full",
      command: "extended-context",
    },
    {
      id: "computer",
      label: l10n.t("Computer use"),
      description: l10n.t("Exposes the native computer-use tool for this session."),
      icon: "device-desktop",
      command: "computer",
    },
    {
      id: "loop",
      label: l10n.t("Loop"),
      description: l10n.t("Repeats your next prompt after every turn until you stop it."),
      icon: "sync",
      command: "loop",
    },
  ];
}

/**
 * Lists every tracked toggle (plan/advisor/fast/extended-context/
 * computer/loop — see ModeToggleId's doc comment) as a titled row with an
 * iOS-style switch, mirroring ModelPopover/ThinkingPopover's
 * spawn-above-the-composer style. Sends the same `/<name> on` /
 * `/<name> off` text a user would type — there is no dedicated RPC
 * command for any of these, so the prompt intent is the only way to
 * drive them. omp has no `/loop on`, so the host turns a loop on.
 * Stays open across flips so more than one can be changed
 * in one visit; only Escape or an outside click (DockBar's own
 * pointerdown listener) closes it.
 *
 * @param activeModeToggles the toggles currently on
 * @param store used to send the on/off prompt
 * @param onClose called on Escape
 * @param unavailableModeToggles toggles the CLI has reported unavailable for the
 *   active model — their switch renders disabled instead of a control that would
 *   silently no-op
 * @param advisors the advisors omp runs while its advisor setting is on, shown in the
 *   Advisor row: a lone one on the title line, several on named lines
 * @param loop the loop omp reports, shown in the Loop row; absent while loop mode is off
 * @returns the popover
 */
export function ModeTogglePopover({
  activeModeToggles,
  unavailableModeToggles,
  advisors,
  loop,
  store,
  onClose,
}: {
  activeModeToggles: readonly ModeToggleId[];
  unavailableModeToggles: readonly ModeToggleId[];
  advisors?: readonly AdvisorInfo[];
  loop?: RpcSessionState["loop"];
  store: HostStore;
  onClose: () => void;
}): ReactNode {
  const active = new Set(activeModeToggles);
  const unavailable = new Set(unavailableModeToggles);
  const defs = modeToggleDefs();
  const loneAdvisor = advisors?.length === 1 ? advisors[0] : undefined;

  const { ref } = usePopover<HTMLDivElement>(onClose);

  // omp reports no event when an advisor stops for quota or an error, so opening reads its status.
  useEffect(() => {
    store.sendIntent({ kind: "refreshSessionState" });
  }, [store]);

  return (
    <div
      ref={ref}
      className="omp-popover omp-mode-toggle-popover"
      role="dialog"
      aria-label={l10n.t("Modes")}
      tabIndex={-1}
    >
      <div className="omp-control-header">
        <h2 className="omp-control-title">
          <Icon name="settings-gear" />
          {l10n.t("Modes")}
        </h2>
        <span className="omp-control-value">
          {active.size === 1 ? l10n.t("1 active") : l10n.t("{0} active", active.size)}
        </span>
      </div>
      {defs.map((def) => {
        const isOn = active.has(def.id);
        const isUnavailable = unavailable.has(def.id);

        return (
          <div
            className="omp-mode-toggle-row"
            data-unavailable={isUnavailable || undefined}
            data-on={isOn || undefined}
            key={def.id}
          >
            <span className="omp-mode-toggle-icon" aria-hidden>
              <Icon name={def.icon} />
            </span>
            <div className="omp-mode-toggle-text">
              <span className="omp-mode-toggle-title">
                {def.label}
                {/* A lone advisor sits on the title line, so the row keeps its height. */}
                {def.id === "advisor" && loneAdvisor ? (
                  <AdvisorModel advisor={loneAdvisor} store={store} />
                ) : null}
              </span>
              <span className="omp-mode-toggle-description">
                {isUnavailable ? (
                  l10n.t("Unavailable for the current model.")
                ) : def.id === "loop" && loop ? (
                  <LoopStatus loop={loop} />
                ) : (
                  def.description
                )}
              </span>
              {/* Several advisors each get a named line under the description. */}
              {def.id === "advisor" && advisors && advisors.length > 1 ? (
                <ul className="omp-advisor-list">
                  {advisors.map((advisor) => (
                    <li key={advisor.name} className="omp-advisor-list-row">
                      <span className="omp-advisor-list-name">{advisor.name}</span>
                      <AdvisorModel advisor={advisor} store={store} />
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isOn}
              aria-label={def.label}
              className="omp-ios-switch"
              data-on={isOn || undefined}
              disabled={isUnavailable}
              onClick={() =>
                store.sendIntent(
                  def.id === "loop" && !isOn
                    ? { kind: "enableLoop" }
                    : { kind: "prompt", text: `/${def.command} ${isOn ? "off" : "on"}` },
                  { echo: false },
                )
              }
            >
              <span className="omp-ios-switch-thumb" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
