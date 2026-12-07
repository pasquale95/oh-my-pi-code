// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { Activity } from "react";
import { useTranscriptScroll } from "./use-transcript-scroll";

const SNAPSHOT = {
  entries: [],
  streamingMessage: undefined,
  activeTools: [],
  pendingApprovals: [],
  sessionState: undefined,
  isStreaming: false,
};

/** Fakes the layout metrics of a scroll element and lets the test play the browser's scroll reset. */
function fakeMetrics(el: HTMLElement, state: { top: number }) {
  Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 1000 });
  Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 100 });
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    get: () => state.top,
    set: (value: number) => {
      state.top = value;
    },
  });
}

function setup() {
  const captured: { onScroll?: () => void } = {};
  const state = { top: 0 };
  function Probe({ revision }: { revision: number }) {
    const { scrollRef, onScroll } = useTranscriptScroll(SNAPSHOT, revision, 0);
    captured.onScroll = onScroll;
    return <div ref={scrollRef} data-testid="scroll" />;
  }
  const view = (mode: "visible" | "hidden", revision = 0) => (
    <Activity mode={mode}>
      <Probe revision={revision} />
    </Activity>
  );
  const result = render(view("visible"));
  const el = result.getByTestId("scroll", { exact: false }) as HTMLElement;
  fakeMetrics(el, state);

  return { ...result, view, el, state, captured };
}

test("a transcript scrolled up keeps its position when its tab is hidden and shown again", () => {
  const { rerender, view, state, captured } = setup();
  // The reader scrolls up from the bottom, which leaves follow mode.
  state.top = 900;
  captured.onScroll!();
  state.top = 300;
  captured.onScroll!();

  // The browser drops the offset of a hidden element.
  rerender(view("hidden"));
  state.top = 0;
  rerender(view("visible"));
  expect(state.top).toBe(300);
});

test("a transcript replaced while hidden follows the bottom when shown", () => {
  const { rerender, view, state, captured } = setup();
  state.top = 900;
  captured.onScroll!();
  state.top = 300;
  captured.onScroll!();

  rerender(view("hidden"));
  rerender(view("hidden", 1));
  state.top = 0;
  rerender(view("visible", 1));
  expect(state.top).toBe(1000);
});
