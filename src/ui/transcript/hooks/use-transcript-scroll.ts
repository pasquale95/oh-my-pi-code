// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { HostSnapshot } from "../../../protocol/host-state";

// A held position expires, so a refused request cannot affect a later replacement.
const HOLD_MS = 5000;

/**
 * Owns transcript follow mode and scroll position while session content arrives.
 *
 * @param snapshot the session snapshot whose content can change transcript height
 * @param transcriptRevision changes whenever the transcript is replaced
 * @param sendRevision changes whenever the reader sends a prompt
 * @returns transcript and content refs, the empty-state flag, the scroll handler, and a
 * function that keeps the reader in place across the next transcript replacement
 */
export function useTranscriptScroll(
  snapshot: Pick<
    HostSnapshot,
    | "entries"
    | "streamingMessage"
    | "activeTools"
    | "pendingApprovals"
    | "sessionState"
    | "isStreaming"
  >,
  transcriptRevision: number,
  sendRevision: number,
) {
  const isEmpty =
    snapshot.entries.length === 0 &&
    !snapshot.streamingMessage &&
    snapshot.activeTools.length === 0 &&
    snapshot.pendingApprovals.length === 0;
  const scroll = useFollowScroll(
    isEmpty,
    [
      snapshot.entries.length,
      snapshot.streamingMessage,
      snapshot.activeTools.length,
      snapshot.pendingApprovals,
      snapshot.sessionState?.isCompacting,
      snapshot.isStreaming,
    ],
    transcriptRevision,
    sendRevision,
  );

  return { ...scroll, isEmpty };
}

/**
 * Owns follow mode and scroll position of any transcript-styled scroll area while content arrives:
 * new content is followed only while the reader is at the bottom.
 *
 * @param isEmpty whether the area shows an empty state instead of its content element
 * @param follow values that change whenever the content's height can change; keep its length fixed
 * @param transcriptRevision changes whenever the content is replaced
 * @param sendRevision changes whenever the reader sends a prompt
 * @returns scroll and content refs, the scroll handler, and a function that keeps the reader
 * in place across the next replacement
 */
export function useFollowScroll(
  isEmpty: boolean,
  follow: readonly unknown[],
  transcriptRevision: number,
  sendRevision: number,
) {
  // Keep follow mode and the last programmatic or observed scroll position.
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  // Revisions already acted on: showing a hidden tab re-runs every effect, which is no replacement.
  const seenTranscriptRevisionRef = useRef(transcriptRevision);
  const seenSendRevisionRef = useRef(sendRevision);
  const heldRef = useRef<{ distanceFromBottom: number; at: number } | undefined>(undefined);

  /**
   * Updates follow mode when the reader scrolls the transcript.
   */
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) {
      return;
    }

    // Only upward scrolling leaves follow mode; layout can enlarge a bottom gap.
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    if (el.scrollTop < lastScrollTopRef.current || nearBottom) {
      atBottomRef.current = nearBottom;
    }
    lastScrollTopRef.current = el.scrollTop;
  };

  // A replaced transcript starts in follow mode. When the reader just showed or hid earlier
  // history, everything below the split is unchanged, so keeping the same distance from the
  // bottom leaves them looking at the same message.
  useLayoutEffect(() => {
    if (seenTranscriptRevisionRef.current === transcriptRevision) {
      return;
    }
    seenTranscriptRevisionRef.current = transcriptRevision;
    const el = scrollRef.current;
    const held = heldRef.current;
    heldRef.current = undefined;
    if (el && held && Date.now() - held.at < HOLD_MS) {
      el.scrollTop = Math.max(0, el.scrollHeight - held.distanceFromBottom);
      lastScrollTopRef.current = el.scrollTop;
      atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;

      return;
    }
    atBottomRef.current = true;
  }, [transcriptRevision]);

  // A hidden tab loses its scroll offset. Showing it re-runs this layout effect, which puts a
  // reader who had scrolled up back where they were; a reader at the bottom is followed below.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && !atBottomRef.current) {
      el.scrollTop = lastScrollTopRef.current;
    }
  }, []);

  // Sending a prompt returns the reader to the bottom, where the reply will appear.
  useLayoutEffect(() => {
    if (seenSendRevisionRef.current === sendRevision) {
      return;
    }
    seenSendRevisionRef.current = sendRevision;
    atBottomRef.current = true;
  }, [sendRevision]);

  /**
   * Remembers where the reader is, so the next transcript replacement keeps them in place.
   */
  const holdScroll = useCallback(() => {
    const el = scrollRef.current;
    if (el) {
      heldRef.current = { distanceFromBottom: el.scrollHeight - el.scrollTop, at: Date.now() };
    }
  }, []);

  // Follow content changes only while the reader remains at the bottom.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !atBottomRef.current) {
      return;
    }
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
  }, [transcriptRevision, sendRevision, ...follow]);

  // Vendored tool details render asynchronously, after the snapshot scroll effect.
  useEffect(() => {
    const scroll = scrollRef.current;
    const content = contentRef.current;
    if (!scroll || !content || typeof ResizeObserver === "undefined") {
      return;
    }

    // Follow deferred content and viewport resizing without disturbing history.
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current) {
        scroll.scrollTop = scroll.scrollHeight;
        lastScrollTopRef.current = scroll.scrollTop;
      }
    });

    // Watch both content growth and viewport size changes.
    observer.observe(content);
    observer.observe(scroll);

    return () => observer.disconnect();
  }, [isEmpty]);

  return { scrollRef, contentRef, onScroll, holdScroll };
}
