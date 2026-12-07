// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useState, type ReactNode } from "react";

/**
 * Keeps a thinking disclosure aligned with a changed default until the reader
 * chooses its state explicitly.
 *
 * @param collapseThinking whether untouched thinking disclosures start collapsed
 * @param children the reasoning content shown when expanded
 * @returns the thinking disclosure with the reader's choice preserved
 */
export function ThinkingDisclosure({
  collapseThinking,
  children,
}: {
  collapseThinking: boolean;
  children: ReactNode;
}): ReactNode {
  // Follow the preference until the reader chooses a disclosure state.
  const [manualOpen, setManualOpen] = useState<boolean>();
  const open = manualOpen ?? !collapseThinking;

  // Keep the disclosure mounted so preference changes preserve its content state.
  return (
    <details className="omp-thinking" open={open}>
      <summary
        onClick={(event) => {
          // Remember the reader's choice instead of applying future default changes.
          event.preventDefault();
          setManualOpen(!open);
        }}
      >
        <span className="omp-thinking-label">{l10n.t("Thinking")}</span>
        <span className="omp-thinking-chev" aria-hidden />
      </summary>
      {children}
    </details>
  );
}
