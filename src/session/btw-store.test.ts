// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { fakeLogger } from "../../test/fakes/logger";
import { btwTopic } from "../../test/fixtures/host-state";
import type { HostDelta } from "../protocol/host-state";
import { BtwStore } from "./btw-store";

/**
 * Builds a store that records what it publishes and warns about.
 *
 * @returns the store, its published deltas and its logged warnings
 */
function buildStore() {
  const deltas: HostDelta[] = [];
  const logger = fakeLogger();
  const store = new BtwStore((delta) => deltas.push(delta), logger);

  return { store, deltas, warnings: logger.warnings };
}

test("a record is stored newest first and published alone", () => {
  const { store, deltas } = buildStore();
  const older = btwTopic({ id: "older", createdAt: 1 });
  const newer = btwTopic({ id: "newer", createdAt: 2 });

  store.applyRecord(older);
  store.applyRecord(newer);

  expect(store.snapshot()).toEqual([newer, older]);
  expect(deltas.at(-1)).toEqual({ kind: "btwTopic", value: newer });
});

test("the last record for an id replaces the topic", () => {
  const { store } = buildStore();

  store.applyRecord(btwTopic({ status: "running", answer: "" }));
  store.applyRecord(btwTopic({ status: "complete", answer: "Done" }));

  expect(store.snapshot()).toEqual([btwTopic({ status: "complete", answer: "Done" })]);
});

test("a delta extends the opening turn and publishes only that topic", () => {
  const { store, deltas } = buildStore();
  store.applyRecord(btwTopic({ id: "other", createdAt: 2 }));
  store.applyRecord(btwTopic({ status: "running", answer: "He" }));

  store.applyDelta("topic-1", "llo");

  expect(store.snapshot()[1]?.answer).toBe("Hello");
  expect(deltas.at(-1)).toEqual({
    kind: "btwTopic",
    value: btwTopic({ status: "running", answer: "Hello" }),
  });
});

test("an interruption marks only running latest turns interrupted and publishes every topic", () => {
  const { store, deltas } = buildStore();
  const turn = { question: "More?", status: "running", createdAt: 2, updatedAt: 2 } as const;
  const done = btwTopic({ id: "done", createdAt: 3 });
  store.applyRecord(done);
  store.applyRecord(btwTopic({ status: "running", answer: "Part" }));
  store.applyRecord(
    btwTopic({ id: "follow", createdAt: 2, followUps: [{ ...turn, answer: "Half" }] }),
  );

  store.interrupt();

  const [first, follow, opening] = store.snapshot();
  expect(first).toBe(done);
  expect(follow?.status).toBe("complete");
  expect(follow?.followUps?.[0]).toMatchObject({ answer: "Half", status: "interrupted" });
  expect(follow?.followUps?.[0]?.updatedAt).toBeGreaterThan(2);
  expect(opening).toMatchObject({ answer: "Part", status: "interrupted" });
  expect(deltas.at(-1)).toEqual({ kind: "btwTopics", value: store.snapshot() });
});

test("a delta extends the latest follow-up and leaves earlier turns alone", () => {
  const { store } = buildStore();
  const turn = { question: "More?", status: "running", createdAt: 2, updatedAt: 2 } as const;
  store.applyRecord(
    btwTopic({
      answer: "First",
      followUps: [
        { ...turn, answer: "" },
        { ...turn, answer: "Se" },
      ],
    }),
  );

  store.applyDelta("topic-1", "cond");

  const [topic] = store.snapshot();
  expect(topic?.answer).toBe("First");
  expect(topic?.followUps?.map((followUp) => followUp.answer)).toEqual(["", "Second"]);
});

test("a delta for an unknown topic is logged and ignored", () => {
  const { store, deltas, warnings } = buildStore();

  store.applyDelta("missing", "text");

  expect(store.snapshot()).toEqual([]);
  expect(deltas).toEqual([]);
  expect(warnings).toHaveLength(1);
});

test("loading history keeps a live topic and adds the saved ones", () => {
  const { store } = buildStore();
  const live = btwTopic({ id: "live", createdAt: 3, answer: "Live and newer" });
  const saved = btwTopic({ id: "saved", createdAt: 1 });
  store.applyRecord(live);

  store.load([btwTopic({ id: "live", createdAt: 3, answer: "Stale" }), saved]);

  expect(store.snapshot()).toEqual([live, saved]);
});

test("loading history orders topics newest first and publishes nothing when it adds none", () => {
  const { store, deltas } = buildStore();
  const [a, b] = [btwTopic({ id: "a", createdAt: 1 }), btwTopic({ id: "b", createdAt: 2 })];

  store.load([a, b]);
  store.load([a]);

  expect(store.snapshot()).toEqual([b, a]);
  expect(deltas).toHaveLength(1);
});

test("reset drops the topics once", () => {
  const { store, deltas } = buildStore();
  store.applyRecord(btwTopic());

  store.reset();
  store.reset();

  expect(store.snapshot()).toEqual([]);
  expect(deltas.at(-1)).toEqual({ kind: "btwTopics", value: [] });
  expect(deltas).toHaveLength(2);
});

test("opening a known topic publishes it and lands in the snapshot; an unknown one is ignored", () => {
  const { store, deltas, warnings } = buildStore();
  store.applyRecord(btwTopic());

  store.setOpenTopic("missing");
  store.setOpenTopic("topic-1");
  store.setOpenTopic("topic-1");

  expect(store.openTopicId()).toBe("topic-1");
  expect(deltas.filter((delta) => delta.kind === "btwOpenTopic")).toEqual([
    { kind: "btwOpenTopic", value: "topic-1" },
  ]);
  expect(warnings).toHaveLength(1);
});

test("reset closes the open topic after dropping the topics", () => {
  const { store, deltas } = buildStore();
  store.applyRecord(btwTopic());
  store.setOpenTopic("topic-1");

  store.reset();

  expect(store.openTopicId()).toBeUndefined();
  expect(deltas.slice(-2)).toEqual([
    { kind: "btwTopics", value: [] },
    { kind: "btwOpenTopic", value: undefined },
  ]);
});

test("a topic that is replaced stays open", () => {
  const { store } = buildStore();
  store.applyRecord(btwTopic({ status: "running" }));
  store.setOpenTopic("topic-1");

  store.applyRecord(btwTopic({ status: "complete" }));
  store.applyDelta("topic-1", "more");

  expect(store.openTopicId()).toBe("topic-1");
});
