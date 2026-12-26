// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";
import type { WorkRun } from "../helpers/work-runs";

// Icons the counter previews before the number stands for the rest.
const PREVIEW_ICONS = 5;

/**
 * Counts the older steps a run holds back, and shows or hides them.
 *
 * @param steps the held steps
 * @param isOpen whether the held steps show
 * @param onToggle shows or hides the held steps
 * @returns the counter
 */
export function HeldSteps({
  steps,
  isOpen,
  onToggle,
}: {
  steps: WorkRun["held"];
  isOpen: boolean;
  onToggle: () => void;
}): ReactNode {
  const icons = [...new Set(steps.map((step) => step.icon))].slice(0, PREVIEW_ICONS);
  const name = isOpen
    ? l10n.t("Hide {0} earlier steps", steps.length)
    : l10n.t("Show {0} earlier steps", steps.length);

  return (
    <button
      type="button"
      className="omp-held-steps"
      aria-label={name}
      aria-expanded={isOpen}
      title={name}
      onClick={onToggle}
    >
      {isOpen ? (
        <>
          <Icon name="fold" />
          <span>{name}</span>
        </>
      ) : (
        <>
          {icons.map((icon) => (
            <Icon key={icon} name={icon} />
          ))}
          <span>+{steps.length}</span>
        </>
      )}
    </button>
  );
}
