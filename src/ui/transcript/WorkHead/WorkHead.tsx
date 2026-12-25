// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useRef, type ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";
import { formatWorkTime, type WorkRun } from "../helpers/work-runs";
import { WalkingPi } from "../WalkingPi/WalkingPi";

// Icons the counter previews before the number stands for the rest.
const PREVIEW_ICONS = 5;

/**
 * Heads a run of steps with what the agent is doing or how long it worked, and counts the older
 * steps the run holds back. Either control shows or hides them.
 *
 * @param run the run under this head
 * @param isOpen whether the held steps show
 * @param isWalking whether pi walks
 * @param onToggle shows or hides the held steps
 * @returns the head, and the counter while steps are held
 */
export function WorkHead({
  run,
  isOpen,
  isWalking,
  onToggle,
}: {
  run: WorkRun;
  isOpen: boolean;
  isWalking: boolean;
  onToggle: () => void;
}): ReactNode {
  const toggleRef = useRef<HTMLButtonElement>(null);
  const label = run.isLive
    ? l10n.t("Working")
    : run.durationMs === undefined
      ? l10n.t("Worked")
      : l10n.t("Worked for {0}", formatWorkTime(run.durationMs));
  const isRunning = run.isLive && isWalking;
  const text = (
    <span>
      <span className="omp-work-label" data-running={isRunning}>
        {label}
      </span>
      {isRunning ? <span className="omp-running-dots" aria-hidden /> : null}
    </span>
  );
  const icons = [...new Set(run.held.map((step) => step.icon))].slice(0, PREVIEW_ICONS);

  return (
    <>
      <div className="omp-work-head">
        <span
          className="omp-operation-icon omp-work-pi"
          data-state={run.isLive ? (isWalking ? "walking" : "waiting") : "done"}
          aria-hidden
        >
          <WalkingPi />
        </span>
        {run.held.length > 0 ? (
          <button
            ref={toggleRef}
            type="button"
            className="omp-work-toggle"
            aria-expanded={isOpen}
            onClick={onToggle}
          >
            {text}
            <span className="omp-thinking-chev" aria-hidden />
          </button>
        ) : (
          text
        )}
      </div>
      {run.held.length > 0 && !isOpen ? (
        <button
          type="button"
          className="omp-work-toggle omp-work-more"
          aria-label={l10n.t("Show {0} earlier steps", run.held.length)}
          title={l10n.t("Show {0} earlier steps", run.held.length)}
          onClick={() => {
            // This button goes away, so the head takes over its focus.
            toggleRef.current?.focus({ preventScroll: true });
            onToggle();
          }}
        >
          {icons.map((name) => (
            <Icon key={name} name={name} />
          ))}
          <span>+{run.held.length}</span>
        </button>
      ) : null}
    </>
  );
}
