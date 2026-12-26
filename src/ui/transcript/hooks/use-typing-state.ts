// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useEffect, useRef, useState } from "react";
import type { TypingState } from "../helpers/work-context";

/**
 * Holds what the typed texts of one conversation share, for `TypingContext`: whether the
 * conversation is already on screen, and which text is typed first.
 *
 * @param revision changes when another conversation takes the place of the one on screen
 * @returns the shared state, the same object for as long as the view is mounted
 */
export function useTypingState(revision = 0): TypingState {
  // Forget the old conversation before the text of the new one mounts.
  const [state] = useState<TypingState>(() => ({ isShown: { current: false }, queue: [] }));
  const shownRevision = useRef(revision);
  if (shownRevision.current !== revision) {
    shownRevision.current = revision;
    state.isShown.current = false;
  }
  useEffect(() => {
    state.isShown.current = true;
  }, [state, revision]);

  return state;
}
