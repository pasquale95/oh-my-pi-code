// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useEffect, useLayoutEffect, useRef, useState } from "react";

// Time between typing steps, about thirty a second.
const STEP_MS = 1000 / 30;
// Fewest characters a step shows, so a slow stream reads as typing.
const MIN_STEP = 3;
// Share of the waiting text a step leaves for later, so a burst is caught up within a second.
const LEFT_PER_STEP = 7 / 8;

/**
 * Finds how much of a text shows after some typing steps.
 *
 * @param text the whole text received so far
 * @param shown how many characters are on screen
 * @param steps how many steps passed, which may be a fraction or many after a pause
 * @returns the new number of characters to show
 */
export function typedLength(text: string, shown: number, steps: number): number {
  const waiting = text.length - shown;
  const typed = Math.max(MIN_STEP * steps, waiting * (1 - LEFT_PER_STEP ** steps));
  const end = Math.min(text.length, shown + Math.ceil(typed));

  // Never cut an emoji in half.
  const last = text.charCodeAt(end - 1);

  return last >= 0xd800 && last <= 0xdbff ? Math.min(text.length, end + 1) : end;
}

/**
 * Types out streamed text at a steady pace instead of in the jumps it arrives in. Text already
 * there when the view mounts, replaced text, and all text under reduced motion show at once.
 *
 * @param text the text received so far
 * @param running whether the text is still streaming; a started line is typed to its end
 * @param fromStart whether the text the view mounts with is new too, so it is typed as well
 * @returns the part of the text to show now
 */
export function useTypedText(text: string, running: boolean, fromStart = false): string {
  const [typed, setTyped] = useState(fromStart ? "" : text);
  const latest = useRef(text);
  const wasBehind = useRef(fromStart);

  // Only text that continues what is on screen can be typed on.
  const isTyping =
    (running || wasBehind.current) &&
    text.startsWith(typed) &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const shown = isTyping ? typed : text;
  const isBehind = shown.length < text.length;
  useLayoutEffect(() => {
    latest.current = text;
    wasBehind.current = isBehind;
    if (!isTyping) {
      setTyped(text);
    }
  }, [text, isTyping, isBehind]);

  // Steps are measured in time, so a throttled timer catches up instead of falling behind.
  useEffect(() => {
    if (!isBehind) {
      return;
    }
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const steps = (now - last) / STEP_MS;
      last = now;
      setTyped((current) =>
        latest.current.slice(0, typedLength(latest.current, current.length, steps)),
      );
    }, STEP_MS);

    return () => clearInterval(timer);
  }, [isBehind]);

  return shown;
}
