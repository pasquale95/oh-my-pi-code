// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { TypingContext } from "../helpers/work-context";

// Time between typing steps, about thirty a second.
const STEP_MS = 1000 / 30;
// Fewest characters a step shows, so a short line does not crawl.
const MIN_STEP = 2;
// How long the text waiting at one moment takes to type, however much it is.
const CATCH_UP_MS = 1000;

/**
 * Finds the even pace that types the waiting text in the catch-up time.
 *
 * @param waiting how many characters are not on screen yet
 * @returns the characters to show per step
 */
export function typingPace(waiting: number): number {
  return Math.max(MIN_STEP, (waiting * STEP_MS) / CATCH_UP_MS);
}

/**
 * Finds how much of a text shows after some typing steps.
 *
 * @param text the whole text received so far
 * @param shown how many characters are on screen
 * @param typed how many characters the steps since then type, which may be a fraction
 * @returns the new number of characters to show
 */
export function typedLength(text: string, shown: number, typed: number): number {
  const end = Math.min(text.length, shown + Math.max(1, Math.round(typed)));

  // Never cut an emoji in half.
  const last = text.charCodeAt(end - 1);

  return last >= 0xd800 && last <= 0xdbff ? Math.min(text.length, end + 1) : end;
}

/**
 * Types out streamed text at a steady pace instead of in the jumps it arrives in. Text already
 * there when the view mounts, replaced text, and all text under reduced motion show at once.
 * The texts of one conversation are typed one after the other, in the order they arrived.
 *
 * @param text the text received so far
 * @param running whether the text is still streaming; a started line is typed to its end
 * @param fromStart whether the text the view mounts with is new too, so it is typed as well
 * @param isHidden whether the reader cannot see the text, so it is written at once
 * @returns the part of the text to show now
 */
export function useTypedText(
  text: string,
  running: boolean,
  fromStart = false,
  isHidden = false,
): string {
  const typing = useContext(TypingContext);
  const queue = typing?.queue;
  const [typed, setTyped] = useState(fromStart ? "" : text);
  const latest = useRef("");
  const pace = useRef(MIN_STEP);
  const wasBehind = useRef(fromStart);

  // Only text that continues what is on screen can be typed on.
  const isTyping =
    !isHidden &&
    typing?.isShown.current !== false &&
    (running || wasBehind.current) &&
    text.startsWith(typed) &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const shown = isTyping ? typed : text;
  const isBehind = shown.length < text.length;
  useLayoutEffect(() => {
    // Set the pace only when text arrives, because doing it on every step would slow down to a crawl.
    if (latest.current !== text) {
      latest.current = text;
      pace.current = typingPace(text.length - shown.length);
    }
    wasBehind.current = isBehind;
    if (!isTyping) {
      setTyped(text);
    }
  }, [text, shown, isTyping, isBehind]);

  // Steps are measured in time, so a throttled timer catches up instead of falling behind.
  useEffect(() => {
    if (!isBehind) {
      return;
    }
    const place = {};
    queue?.push(place);
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const steps = (now - last) / STEP_MS;
      last = now;

      // Wait for the texts before this one, and type faster while others wait for it.
      if (queue && queue[0] !== place) {
        return;
      }
      const count = pace.current * steps * (queue?.length ?? 1);
      setTyped((current) =>
        latest.current.slice(0, typedLength(latest.current, current.length, count)),
      );
    }, STEP_MS);

    return () => {
      clearInterval(timer);
      queue?.splice(queue.indexOf(place), 1);
    };
  }, [isBehind, queue]);

  return shown;
}
