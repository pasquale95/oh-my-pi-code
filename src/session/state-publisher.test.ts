// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { btwTopic } from "../../test/fixtures/host-state";
import type { HostDelta } from "../protocol/host-state";
import { StatePublisher } from "./state-publisher";

test("a later state change flushes the newest token delta ahead of it", () => {
  const publisher = new StatePublisher();
  const deltas: string[] = [];
  publisher.onDelta((delta) => deltas.push(delta.kind));

  publisher.emit({ kind: "streamingMessage", value: undefined });
  publisher.emit({ kind: "streaming", value: false });

  expect(deltas).toEqual(["streamingMessage", "streaming"]);
});

test("held token deltas are dropped without notifying listeners after an interruption", () => {
  const publisher = new StatePublisher();
  const deltas: HostDelta["kind"][] = [];
  publisher.onDelta((delta) => deltas.push(delta.kind));

  publisher.emit({ kind: "activeTools", value: [] });
  publisher.discardHeld();
  publisher.emit({ kind: "streaming", value: false });

  expect(deltas).toEqual(["streaming"]);
});

test("held extension statuses and widgets still arrive after the conversation's deltas are dropped", () => {
  const publisher = new StatePublisher();
  const deltas: HostDelta["kind"][] = [];
  publisher.onDelta((delta) => deltas.push(delta.kind));

  publisher.emit({ kind: "statusLine", value: ["FULL"] });
  publisher.emit({ kind: "activeTools", value: [] });
  publisher.emit({ kind: "widgets", value: [] });
  publisher.discardHeld();
  publisher.flush();

  expect(deltas).toEqual(["statusLine", "widgets"]);
});

test("one-off messages reach outbound listeners and unsubscribing stops delivery", () => {
  const publisher = new StatePublisher();
  const messages: string[] = [];
  const subscription = publisher.onOutbound((message) => messages.push(message.kind));

  publisher.outbound({ kind: "promptSettled", echoId: "echo-1" });
  subscription.dispose();
  publisher.outbound({ kind: "promptSettled", echoId: "echo-2" });

  expect(messages).toEqual(["promptSettled"]);
});

test("side-question topics are held per topic, so each topic's newest value arrives", () => {
  const publisher = new StatePublisher();
  const deltas: HostDelta[] = [];
  publisher.onDelta((delta) => deltas.push(delta));
  const a = btwTopic({ id: "a", answer: "A" });
  const b = btwTopic({ id: "b", answer: "B" });

  publisher.emit({ kind: "btwTopic", value: btwTopic({ id: "a", answer: "" }) });
  publisher.emit({ kind: "btwTopic", value: b });
  publisher.emit({ kind: "btwTopic", value: a });
  publisher.flush();

  expect(deltas).toEqual([
    { kind: "btwTopic", value: a },
    { kind: "btwTopic", value: b },
  ]);
});

test("a dictation update is sent at once, so an interruption cannot drop the final text", () => {
  // Arrange: a listener on the publisher.
  const publisher = new StatePublisher();
  const deltas: HostDelta[] = [];
  publisher.onDelta((delta) => deltas.push(delta));
  const ended = {
    kind: "dictation",
    value: { captureId: "c1", state: "ended", text: "hi" },
  } as const;

  // Act: the final update arrives, then held deltas are discarded, as on Clear Context.
  publisher.emit(ended);
  publisher.discardHeld();

  // Assert: the view received the final update.
  expect(deltas).toEqual([ended]);
  publisher.dispose();
});
