// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { btwTopic, readySnapshot } from "../../../../test/fixtures/host-state";
import type { BtwTopic } from "../../../protocol/omp";
import { HostStore } from "../../state/store";
import { useSideQuestion } from "./use-side-question";

test("answer tokens of the open topic do not render the composer's side-question state", () => {
  // A side question answers in the open topic.
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: readySnapshot({
      btwTopics: [btwTopic({ status: "running", answer: "" })],
      btwOpenTopicId: "topic-1",
    }),
  });
  const deliver = (value: BtwTopic) =>
    act(() => store.handleMessage({ kind: "delta", delta: { kind: "btwTopic", value } }));
  let renders = 0;
  let isTopicRunning: boolean | undefined;
  function Probe() {
    renders += 1;
    isTopicRunning = useSideQuestion(store, { current: null }).isTopicRunning;
    return null;
  }
  render(<Probe />);
  renders = 0;

  // Its tokens leave the composer's state alone; only the popup subscribes to them.
  for (const answer of ["a", "ab", "abc"]) {
    deliver(btwTopic({ status: "running", answer }));
  }
  expect(renders).toBe(0);

  // The finished answer changes what the composer shows, once.
  deliver(btwTopic({ answer: "abc" }));
  expect(renders).toBe(1);
  expect(isTopicRunning).toBe(false);
});
