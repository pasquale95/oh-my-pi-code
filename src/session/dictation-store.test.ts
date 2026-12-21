// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { fakeLogger } from "../../test/fakes/logger";
import { RpcCommandError } from "../protocol/errors";
import type { HostDelta } from "../protocol/host-state";
import { DictationStore } from "./dictation-store";

/** Settles one command's reply. */
interface Reply {
  resolve(value: unknown): void;
  reject(error: unknown): void;
}

/** A store whose commands wait until the test settles them, with what it sent, showed and published. */
interface Harness {
  readonly store: DictationStore;
  // Commands sent to omp, each with the settler of its reply.
  readonly commands: { type: string; captureId?: string; settle: Reply }[];
  // Error popups shown to the user.
  readonly errors: string[];
  // State deltas published to the view.
  readonly deltas: HostDelta[];
  // Resolves once the store sends its next command.
  nextCommand(): Promise<void>;
}

/**
 * Builds a store whose commands wait until the test settles them. Uses `new Promise`, because the
 * extension host may run on Node 20, which lacks `Promise.withResolvers`.
 *
 * @returns the store, the commands it sent with their settlers, and the errors it showed
 */
function buildStore(): Harness {
  const commands: Harness["commands"] = [];
  const errors: string[] = [];
  const deltas: HostDelta[] = [];
  let markSent = () => {};
  let sent = new Promise<void>((resolve) => (markSent = resolve));
  const store = new DictationStore(
    async (command) => {
      const reply = new Promise<unknown>((resolve, reject) => {
        commands.push({ ...command, settle: { resolve, reject } });
      });
      markSent();
      sent = new Promise<void>((resolve) => (markSent = resolve));

      return reply;
    },
    (delta) => deltas.push(delta),
    { info() {}, warn() {}, error: (message) => void errors.push(message) },
    fakeLogger(),
  );

  return { store, commands, errors, deltas, nextCommand: async () => sent };
}

/**
 * Starts a capture and reads the id the store chose for it.
 *
 * @param harness the store and its recorded commands
 * @returns the pending start and the capture id
 */
function startCapture(harness: Harness) {
  const started = harness.store.start();
  const captureId = harness.commands.at(-1)?.captureId ?? "";

  return { started, captureId };
}

test("a capture shows its preview and keeps the final text until the composer takes it", async () => {
  // Arrange: a capture omp records.
  const harness = buildStore();
  const { store, commands } = harness;
  const { started, captureId } = startCapture(harness);
  expect(store.snapshot()).toEqual({ captureId, state: "starting", text: "" });
  store.handle({ type: "dictation_state", captureId, state: "recording" });
  commands[0]?.settle.resolve(undefined);
  await started;

  // Act: each preview replaces the last, then omp ends the capture.
  store.handle({ type: "dictation_transcript", captureId, text: "add a" });
  store.handle({ type: "dictation_transcript", captureId, text: "add a test" });
  expect(store.snapshot()).toEqual({ captureId, state: "recording", text: "add a test" });
  store.handle({ type: "dictation_end", captureId, text: "add a test." });

  // Assert: the text waits for the composer and only its capture id retires it.
  expect(store.snapshot()).toEqual({ captureId, state: "ended", text: "add a test." });
  store.applied("another");
  expect(store.snapshot()?.state).toBe("ended");
  store.applied(captureId);
  expect(store.snapshot()).toBeUndefined();
  expect(harness.errors).toEqual([]);
});

test("a start sent during a capture is ignored", async () => {
  // Arrange: a capture still starting.
  const harness = buildStore();
  startCapture(harness);

  // Act: a second start arrives.
  await harness.store.start();

  // Assert: omp received one start.
  expect(harness.commands.map((command) => command.type)).toEqual(["dictation_start"]);
});

test("cancelling a start that is still loading shows no popup and unlocks the draft", async () => {
  // Arrange: a capture omp is still starting.
  const harness = buildStore();
  const { store, commands } = harness;
  const { started, captureId } = startCapture(harness);

  // Act: the user stops it; omp rejects the start, then sends its end frame.
  void store.stop();
  commands[0]?.settle.reject(new Error("Dictation start cancelled"));
  await started;
  store.handle({ type: "dictation_end", captureId, text: "" });

  // Assert: the stop reached omp, nothing was shown and no capture is left.
  expect(commands.map((command) => command.type)).toEqual(["dictation_start", "dictation_stop"]);
  expect(harness.errors).toEqual([]);
  expect(store.snapshot()).toBeUndefined();
});

test("a start omp refuses before creating the capture shows exactly one popup", async () => {
  // Arrange: a capture omp is starting.
  const harness = buildStore();
  const { started } = startCapture(harness);

  // Act: omp answers with an error and sends no frame, as when speech-to-text is disabled.
  harness.commands[0]?.settle.reject(
    new Error("Speech-to-text is disabled. Enable it in settings: stt.enabled"),
  );
  await started;

  // Assert: one popup, and the draft unlocks.
  expect(harness.errors).toEqual([
    "Microphone not available: Speech-to-text is disabled. Enable it in settings: stt.enabled",
  ]);
  expect(harness.store.snapshot()).toBeUndefined();
});

test("a start that fails after omp created the capture shows one popup for its two reports", async () => {
  // Arrange: a capture omp is starting.
  const harness = buildStore();
  const { started, captureId } = startCapture(harness);

  // Act: omp sends the end frame with the error first, then rejects the start.
  harness.store.handle({ type: "dictation_end", captureId, text: "", error: "No input device" });
  harness.commands[0]?.settle.reject(new Error("No input device"));
  await started;

  // Assert: the end frame won and the rejection added nothing.
  expect(harness.errors).toEqual(["Microphone not available: No input device"]);
  expect(harness.store.snapshot()).toBeUndefined();
});

test("a failure after recording keeps the partial text and shows the error once", () => {
  // Arrange: a capture that recorded some speech.
  const harness = buildStore();
  const { captureId } = startCapture(harness);
  harness.store.handle({ type: "dictation_state", captureId, state: "recording" });
  harness.store.handle({ type: "dictation_transcript", captureId, text: "fix the" });

  // Act: omp ends it with an error.
  harness.store.handle({
    type: "dictation_end",
    captureId,
    text: "fix the",
    error: "Model crashed",
  });

  // Assert: the text waits for the composer and the error is shown once.
  expect(harness.store.snapshot()).toEqual({ captureId, state: "ended", text: "fix the" });
  expect(harness.errors).toEqual(["Dictation failed: Model crashed"]);
});

test("frames for another capture change nothing", () => {
  // Arrange: a capture omp is starting.
  const harness = buildStore();
  const { captureId } = startCapture(harness);
  const published = harness.deltas.length;

  // Act: frames name a capture this store did not start.
  harness.store.handle({ type: "dictation_state", captureId: "other", state: "recording" });
  harness.store.handle({ type: "dictation_transcript", captureId: "other", text: "x" });
  harness.store.handle({ type: "dictation_end", captureId: "other", text: "x", error: "boom" });

  // Assert: the capture and the user saw none of them.
  expect(harness.store.snapshot()).toEqual({ captureId, state: "starting", text: "" });
  expect(harness.deltas.length).toBe(published);
  expect(harness.errors).toEqual([]);
});

test("levels update the live capture and other captures' levels are ignored", () => {
  // Arrange: a recording capture.
  const harness = buildStore();
  const { captureId } = startCapture(harness);
  harness.store.handle({ type: "dictation_state", captureId, state: "recording" });

  // Act: one level for it, one for a stale capture.
  harness.store.handle({ type: "dictation_levels", captureId, level: 0.4 });
  const published = harness.deltas.length;
  harness.store.handle({ type: "dictation_levels", captureId: "other", level: 0.9 });

  // Assert: only the active capture's level shows.
  expect(harness.store.snapshot()?.level).toBe(0.4);
  expect(harness.deltas.length).toBe(published);
});

test("a lost connection unlocks a live capture but keeps a final text", () => {
  // Arrange: one live capture, and one that ended with text.
  const live = buildStore();
  startCapture(live);
  const ended = buildStore();
  const { captureId } = startCapture(ended);
  ended.store.handle({ type: "dictation_end", captureId, text: "keep me" });

  // Act: both connections are gone.
  live.store.reset();
  ended.store.reset();

  // Assert: only the final text is left.
  expect(live.store.snapshot()).toBeUndefined();
  expect(ended.store.snapshot()).toEqual({ captureId, state: "ended", text: "keep me" });
});

test("a start that times out stops omp and keeps the draft locked until omp answers", async () => {
  // Arrange: a capture omp is starting.
  const harness = buildStore();
  const { started } = startCapture(harness);

  // Act: the client stops waiting for the start.
  const stopSent = harness.nextCommand();
  harness.commands[0]?.settle.reject(
    new RpcCommandError("request_timeout", "omp dictation_start timed out"),
  );
  await stopSent;

  // Assert: omp is asked to stop, and the draft stays locked until it answers.
  expect(harness.commands.map((command) => command.type)).toEqual([
    "dictation_start",
    "dictation_stop",
  ]);
  expect(harness.store.snapshot()?.state).toBe("starting");
  harness.commands[1]?.settle.resolve({ text: "" });
  await started;
  expect(harness.store.snapshot()).toBeUndefined();
  expect(harness.errors).toEqual(["Microphone not available: omp dictation_start timed out"]);
});

test("a start that timed out but recorded keeps omp's text and shows no popup", async () => {
  // Arrange: a capture whose start reply timed out.
  const harness = buildStore();
  const { started, captureId } = startCapture(harness);
  const stopSent = harness.nextCommand();
  harness.commands[0]?.settle.reject(
    new RpcCommandError("request_timeout", "omp dictation_start timed out"),
  );
  await stopSent;

  // Act: omp ends the capture it had opened, then answers the stop.
  harness.store.handle({ type: "dictation_end", captureId, text: "it did record" });
  harness.commands[1]?.settle.resolve({ text: "it did record" });
  await started;

  // Assert: the text waits for the composer and nothing failed.
  expect(harness.store.snapshot()).toEqual({ captureId, state: "ended", text: "it did record" });
  expect(harness.errors).toEqual([]);
});
