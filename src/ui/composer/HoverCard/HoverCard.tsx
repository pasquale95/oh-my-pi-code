// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useEffect, useRef, useState, type ReactNode } from "react";
import { slideOutRef } from "../../helpers/motion";

/**
 * A floating readout that explains its anchor on hover or focus.
 *
 * The card shares the dock's floating surface and aligns to the composer's
 * edge, keeping long readouts inside narrow chat panels.
 *
 * @param card the card content, rendered above the anchor
 * @param align which composer edge the card hugs
 * @param children the anchor content
 * @returns the anchored hover card wrapper
 */
export function HoverCard({
  card,
  align = "left",
  children,
}: {
  card: ReactNode;
  align?: "left" | "right";
  children: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  const show = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(true), 400);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setOpen(false);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <span
      className="omp-hover-anchor"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onKeyDown={(e) => {
        // Claim Escape only while the card is visible, so it does not also cancel pending questions.
        if (e.key === "Escape" && open) {
          e.preventDefault();
          hide();
        }
      }}
    >
      {children}
      {open ? (
        <div ref={slideOutRef} className={`omp-hover-card omp-hover-card-${align}`} role="tooltip">
          {card}
        </div>
      ) : null}
    </span>
  );
}

/**
 * One label/value line of a hover card: dim label left, bright value
 * right, tabular numerals so figures stop jittering.
 *
 * @param label the readout name
 * @param value the readout value
 * @returns the row element
 */
export function HoverRow({ label, value }: { label: string; value: ReactNode }): ReactNode {
  return (
    <div className="omp-hover-row">
      <span className="omp-hover-label">{label}</span>
      <span className="omp-hover-value">{value}</span>
    </div>
  );
}
