// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import type { HostSnapshot } from "../../../protocol/host-state";
import { WalkingPi } from "../WalkingPi/WalkingPi";

/**
 * The whimsical words cycled while the agent works.
 *
 * @returns one translated word per frame of the word cycle
 */
function activityWords(): string[] {
  return [
    l10n.t("Pondering"),
    l10n.t("Noodling"),
    l10n.t("Woolgathering"),
    l10n.t("Moonwalking"),
    l10n.t("Daydreaming"),
    l10n.t("Meandering"),
    l10n.t("Doodling"),
    l10n.t("Percolating"),
    l10n.t("Marinating"),
    l10n.t("Pottering"),
    l10n.t("Ruminating"),
    l10n.t("Bumbling"),
    l10n.t("Dawdling"),
    l10n.t("Whittling"),
    l10n.t("Tinkering"),
    l10n.t("Ambling"),
    l10n.t("Wandering"),
    l10n.t("Moseying"),
    l10n.t("Puttering"),
    l10n.t("Musing"),
    l10n.t("Stargazing"),
    l10n.t("Cloudwatching"),
    l10n.t("Humming"),
    l10n.t("Whistling"),
    l10n.t("Scribbling"),
    l10n.t("Frolicking"),
    l10n.t("Rambling"),
    l10n.t("Sauntering"),
    l10n.t("Loitering"),
    l10n.t("Lollygagging"),
    l10n.t("Bobbing"),
    l10n.t("Wobbling"),
    l10n.t("Wiggling"),
    l10n.t("Shuffling"),
    l10n.t("Sashaying"),
    l10n.t("Pirouetting"),
    l10n.t("Skipping"),
    l10n.t("Tiptoeing"),
    l10n.t("Somersaulting"),
    l10n.t("Cartwheeling"),
    l10n.t("Bamboozling"),
    l10n.t("Flummoxing"),
    l10n.t("Galumphing"),
    l10n.t("Flibbertigibbeting"),
  ];
}

/**
 * Spells one frame of a fixed activity text with its trailing dots.
 *
 * @param text the translated text, such as the compaction word
 * @param dots how many dots follow the text
 * @returns the text with its dots
 */
function dottedText(text: string, dots: number): string {
  return `${text}${".".repeat(dots)}`;
}

/**
 * Names the advisors the paused agent waits for.
 *
 * @param advisors the named advisors, empty when only the unnamed default advisor reviews
 * @returns the translated waiting text
 */
function advisorWaitLabel(advisors: readonly string[]): string {
  return advisors.length > 0
    ? l10n.t("Waiting for review by {0}", advisors.join(", "))
    : l10n.t("Waiting for advisor review");
}

/**
 * Animates decorative DOM text without rerendering the chat or announcing each frame.
 *
 * @param props the activity inputs
 * @param props.fixedText a text that cycles its dots instead of whimsical words, such as the compaction word
 * @param props.squash whether the walking glyph takes its squashed compaction pose
 * @returns the inline glyph and activity word
 */
function PlayfulActivity({
  fixedText,
  squash,
}: {
  fixedText: string | undefined;
  squash: boolean;
}): ReactNode {
  const ref = useRef<HTMLSpanElement>(null);
  // The words never change, so one translated set serves every animation frame.
  const words = useMemo(activityWords, []);
  useEffect(() => {
    const element = ref.current;
    const glyph = element?.querySelector<HTMLElement>(".omp-activity-glyph");
    const word = element?.querySelector<HTMLElement>(".omp-activity-word");
    if (!glyph || !word) {
      return;
    }

    // A fixed text cycles dots in order; normal work shuffles without boundary repeats.
    let bag: string[] = [];
    let last = "";
    let dots = 0;
    const nextWord = () => {
      if (fixedText !== undefined) {
        return dottedText(fixedText, dots++ % 4);
      }
      if (bag.length === 0) {
        bag = [...words];
        for (let index = bag.length - 1; index > 0; index--) {
          const other = Math.floor(Math.random() * (index + 1));
          [bag[index], bag[other]] = [bag[other]!, bag[index]!];
        }
        if (bag.at(-1) === last) {
          [bag[0], bag[bag.length - 1]] = [bag[bag.length - 1]!, bag[0]!];
        }
      }
      last = bag.pop()!;
      return last;
    };

    // Pause the walk and the word clock when hidden or reduced motion is requested.
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let wordTimer: number | undefined;
    let displayed = nextWord();
    let target = "";
    const suffix = fixedText !== undefined ? "" : "…";
    const stop = () => {
      window.clearTimeout(wordTimer);
      if (target) {
        displayed = target;
        target = "";
        word.textContent = `${displayed}${suffix}`;
      }
    };
    const rotateWord = () => {
      wordTimer = window.setTimeout(
        () => {
          target = nextWord();
          let position = 0;
          // Replace one character beneath the cursor, retaining the untouched old suffix.
          const replaceLetter = () => {
            if (position >= Math.max(displayed.length, target.length)) {
              displayed = target;
              target = "";
              word.textContent = `${displayed}${suffix}`;
              rotateWord();
              return;
            }
            const cursor = document.createElement("span");
            cursor.className = "omp-activity-cursor";
            cursor.textContent = target[position] ?? "\u00a0";
            word.replaceChildren(
              document.createTextNode(target.slice(0, position)),
              cursor,
              document.createTextNode(`${displayed.slice(position + 1)}${suffix}`),
            );
            position++;
            wordTimer = window.setTimeout(replaceLetter, 55);
          };
          replaceLetter();
        },
        2000 + Math.random() * 2000,
      );
    };
    const sync = () => {
      stop();
      // Play state is not inherited, so CSS pauses every walking part from this flag.
      const paused = document.hidden || motion.matches;
      glyph.toggleAttribute("data-paused", paused);
      if (paused) {
        return;
      }
      rotateWord();
    };
    word.textContent = `${displayed}${suffix}`;
    sync();
    motion.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);

    return () => {
      stop();
      motion.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [fixedText]);

  return (
    <span className="omp-activity-playful" ref={ref} aria-hidden="true">
      <span className="omp-activity-glyph">
        <WalkingPi squash={squash} />
      </span>{" "}
      <span className="omp-activity-word">{fixedText ?? `${words[0]}…`}</span>
    </span>
  );
}

/**
 * Host fields that decide whether and how activity is shown.
 */
type ActivitySnapshot = Pick<
  HostSnapshot,
  | "connectionState"
  | "pendingAsk"
  | "pendingApprovals"
  | "pendingGenericRequests"
  | "sessionState"
  | "isStreaming"
  | "advisorWait"
>;

/**
 * Describes the current host work or blocking request.
 *
 * @param snapshot the authoritative host state, including connection and pending requests
 * @returns the activity label, or undefined when no activity row is shown
 */
export function activityLabel(snapshot: ActivitySnapshot): string | undefined {
  // A disconnected host cannot still be processing or waiting for a response.
  if (snapshot.connectionState !== "ready" && snapshot.connectionState !== "streaming") {
    return undefined;
  }

  // Pending questions already show their waiting state on the conversation timeline.
  if (snapshot.pendingAsk) {
    return undefined;
  }

  // Blocking requests take precedence over running or compacting work.
  if (snapshot.pendingApprovals.length > 0) {
    return l10n.t("Awaiting approval");
  }
  if (snapshot.pendingGenericRequests.length > 0) {
    return l10n.t("Waiting for answers");
  }
  if (snapshot.sessionState?.isCompacting) {
    return l10n.t("Compacting context");
  }
  if (snapshot.advisorWait) {
    return advisorWaitLabel(snapshot.advisorWait);
  }

  return snapshot.isStreaming ? l10n.t("Working") : undefined;
}

/**
 * Shows current host work or a blocking request without following transcript scroll.
 *
 * @param snapshot the authoritative host state, including connection and pending requests
 * @returns a static waiting row, an animated work row, or nothing when inactive
 */
export function ActivityIndicator({ snapshot }: { snapshot: ActivitySnapshot }): ReactNode {
  // Nothing is shown while the host is idle, disconnected, or asking a question.
  const label = activityLabel(snapshot);
  if (!label) {
    return null;
  }
  const isWaiting =
    snapshot.pendingApprovals.length > 0 || snapshot.pendingGenericRequests.length > 0;
  const compacting = !!snapshot.sessionState?.isCompacting;
  // Compaction and advisor review keep the walk but show their own text instead of whimsical words.
  const fixedText = compacting ? l10n.t("Compacting") : snapshot.advisorWait ? label : undefined;

  // Only descriptive state enters the live region; decimal motion is decorative.
  return (
    <div className="omp-activity" data-running={!isWaiting} role="status" aria-atomic="true">
      {!isWaiting ? <PlayfulActivity fixedText={fixedText} squash={compacting} /> : null}
      <span className={`omp-activity-label${!isWaiting ? " omp-activity-label-hidden" : ""}`}>
        {label}
      </span>
    </div>
  );
}
