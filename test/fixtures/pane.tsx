// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useRef, type ReactNode } from "react";
import { PaneScopeContext } from "../../src/ui/components/hooks/use-pane-events";

/**
 * Wraps content the way the chat shell wraps one visible conversation pane.
 *
 * @param focused whether the host reports this pane as the tab's focused pane
 * @param label test id of the pane's wrapper element
 * @param children the pane's content
 * @returns the pane wrapper providing its scope
 */
export function Pane({
  focused,
  label,
  children,
}: {
  focused: boolean;
  label: string;
  children: ReactNode;
}): ReactNode {
  const root = useRef<HTMLDivElement>(null);

  return (
    <div ref={root} className="omp-pane" tabIndex={-1} data-testid={label}>
      <PaneScopeContext.Provider value={{ root, focused, canClose: true }}>
        <div className="omp-app">{children}</div>
      </PaneScopeContext.Provider>
    </div>
  );
}
