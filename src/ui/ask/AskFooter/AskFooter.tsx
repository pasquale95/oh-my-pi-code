// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";

interface AskFooterProps {
  // Whether the answers are already on their way to the host.
  readonly submitted: boolean;
  // Milliseconds left before a timeout auto-selects, when one is running.
  readonly remaining: number | undefined;
}

/**
 * Renders the submit control and informational timeout.
 *
 * @param props the form's submission and timeout state
 * @returns the question form footer
 */
export function AskFooter({ submitted, remaining }: AskFooterProps): ReactNode {
  return (
    <footer className="omp-ask-footer">
      {remaining !== undefined ? (
        <span className="omp-ask-timeout" role="timer">
          {l10n.t("Auto-selecting in {0}s…", Math.ceil(remaining / 1000))}
        </span>
      ) : null}
      <button className="omp-primary-button" type="submit" disabled={submitted}>
        {submitted ? l10n.t("Submitting…") : l10n.t("Submit answers")}
      </button>
    </footer>
  );
}
