// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import {
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { MAX_PANE_RATIO, MIN_PANE_RATIO } from "../../../protocol/pane-tree";
import { clampRatio, type DividerGeometry } from "../helpers/pane-geometry";

// Share of a split that one arrow key press moves the divider.
const KEYBOARD_STEP = 0.05;

/**
 * The draggable line between the two sides of a split. A drag follows the pointer
 * through pointer capture on the divider itself, so no page-wide listener exists,
 * previews the ratio live, and commits it once when the pointer is released. A
 * cancelled drag commits nothing. Arrow keys, Home and End resize it from the keyboard.
 *
 * @param divider the split the divider belongs to, with the ratio to show
 * @param area the element the tab's panes fill, which converts pointer positions to ratios
 * @param onPreview shows a ratio live while the drag goes on
 * @param onCommit keeps a final ratio
 * @param onCancel drops the live ratio of an aborted drag
 * @returns the separator
 */
export function PaneDivider({
  divider,
  area,
  onPreview,
  onCommit,
  onCancel,
}: {
  divider: DividerGeometry;
  area: RefObject<HTMLDivElement | null>;
  onPreview: (splitId: string, ratio: number) => void;
  onCommit: (splitId: string, ratio: number) => void;
  onCancel: () => void;
}): ReactNode {
  const { splitId, direction, rect, ratio } = divider;
  const isVertical = direction === "right";
  const [isDragging, setDragging] = useState(false);
  const dragging = useRef(false);

  // Turns a pointer position into a ratio of the split; an area without size gives none.
  const ratioAt = (event: PointerEvent<HTMLDivElement>): number | undefined => {
    const bounds = area.current?.getBoundingClientRect();
    const extent = bounds ? (isVertical ? bounds.width * rect.w : bounds.height * rect.h) : 0;
    if (!bounds || !(extent > 0)) {
      return undefined;
    }
    const offset = isVertical
      ? event.clientX - bounds.left - rect.x * bounds.width
      : event.clientY - bounds.top - rect.y * bounds.height;

    return clampRatio(offset / extent);
  };

  const finish = () => {
    dragging.current = false;
    setDragging(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Modified arrows belong to the pane navigation shortcuts.
    if (event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    const steps: Record<string, number> = isVertical
      ? { ArrowLeft: -KEYBOARD_STEP, ArrowRight: KEYBOARD_STEP }
      : { ArrowUp: -KEYBOARD_STEP, ArrowDown: KEYBOARD_STEP };
    const delta = steps[event.key];
    const next =
      event.key === "Home"
        ? MIN_PANE_RATIO
        : event.key === "End"
          ? MAX_PANE_RATIO
          : delta === undefined
            ? undefined
            : clampRatio(ratio + delta);
    if (next === undefined) {
      return;
    }
    event.preventDefault();
    if (next !== ratio) {
      onCommit(splitId, next);
    }
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={l10n.t("Resize panes")}
      aria-orientation={isVertical ? "vertical" : "horizontal"}
      aria-valuemin={MIN_PANE_RATIO * 100}
      aria-valuemax={MAX_PANE_RATIO * 100}
      aria-valuenow={Math.round(ratio * 100)}
      className="omp-pane-divider"
      data-direction={direction}
      data-dragging={isDragging}
      style={{
        ...({
          "--omp-divider-start": `${(isVertical ? rect.x + rect.w : rect.y + rect.h) * 100}%`,
        } as CSSProperties),
        ...(isVertical
          ? {
              left: `${(rect.x + rect.w * ratio) * 100}%`,
              top: `${rect.y * 100}%`,
              height: `${rect.h * 100}%`,
            }
          : {
              top: `${(rect.y + rect.h * ratio) * 100}%`,
              left: `${rect.x * 100}%`,
              width: `${rect.w * 100}%`,
            }),
      }}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        if (event.button !== 0) {
          return;
        }
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        dragging.current = true;
        setDragging(true);
      }}
      onPointerMove={(event) => {
        const next = dragging.current ? ratioAt(event) : undefined;
        if (next !== undefined) {
          onPreview(splitId, next);
        }
      }}
      onPointerUp={(event) => {
        if (!dragging.current) {
          return;
        }
        const next = ratioAt(event);
        finish();
        event.currentTarget.releasePointerCapture?.(event.pointerId);
        if (next === undefined) {
          onCancel();
        } else {
          onCommit(splitId, next);
        }
      }}
      onPointerCancel={() => {
        if (dragging.current) {
          finish();
          onCancel();
        }
      }}
      onLostPointerCapture={() => {
        if (dragging.current) {
          finish();
          onCancel();
        }
      }}
    />
  );
}
