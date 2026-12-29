// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";

/**
 * Shows reasoning under a label that opens and closes it.
 *
 * @param open whether the reasoning shows
 * @param onToggle called with the state the reader chose
 * @param children the reasoning content shown when expanded
 * @returns the thinking disclosure
 */
export function ThinkingDisclosure({
  open,
  onToggle,
  children,
}: {
  open: boolean;
  onToggle: (open: boolean) => void;
  children: ReactNode;
}): ReactNode {
  // Keep the disclosure mounted so preference changes preserve its content state.
  return (
    <details className="omp-thinking" open={open}>
      <summary
        title={open ? l10n.t("Collapse thinking") : l10n.t("Expand thinking")}
        onClick={(event) => {
          // The owner holds the state, so the browser must not change it as well.
          event.preventDefault();
          onToggle(!open);
        }}
      >
        <span className="omp-thinking-label">{l10n.t("Thinking")}</span>
        <span className="omp-thinking-chev" aria-hidden />
      </summary>
      {children}
    </details>
  );
}
