// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { randomUUID } from "node:crypto";
import type { LoggerPort } from "../ports/platform";
import type { NotifierPort } from "../ports/ui";
import { errorMessage, RpcCommandError } from "../protocol/errors";
import type { DictationCapture, HostDelta } from "../protocol/host-state";
import type { OmpEvent, RpcCommand } from "../protocol/omp";

/**
 * How long a dictation command may take, as omp's own clients allow: a first start may download
 * and load a speech model, and a stop may wait for a slow transcription.
 */
const DICTATION_TIMEOUT_MS = 600_000;

/**
 * The two dictation commands the store sends to omp.
 */
type DictationCommand = Extract<RpcCommand, { type: "dictation_start" | "dictation_stop" }>;

/**
 * Owns the dictation capture of one conversation. omp opens the microphone and transcribes; this
 * store starts and stops the capture, mirrors its state and preview for the view, and keeps the
 * final text until the composer takes it.
 *
 * A capture ends once, with the first ending message for its id: omp's end frame, or a rejected
 * start when omp refused before it created the capture and so never sends an end frame.
 */
export class DictationStore {
  // The capture in progress, or the ended one whose text the composer has not taken yet.
  #capture: DictationCapture | undefined;
  // Whether the user stopped the capture before it recorded; its end is a cancel, not a failure.
  #isCancelled = false;
  // Whether the capture recorded, which tells a failed recording from a microphone that never opened.
  #hasRecorded = false;

  /**
   * Creates a store with no capture.
   *
   * @param send sends a dictation command to omp with the given deadline in milliseconds
   * @param emit publishes state deltas
   * @param notifier shows a failed capture to the user
   * @param logger records failures that carry nothing to show
   */
  constructor(
    private readonly send: (command: DictationCommand, timeoutMs: number) => Promise<unknown>,
    private readonly emit: (delta: HostDelta) => void,
    private readonly notifier: NotifierPort,
    private readonly logger: LoggerPort,
  ) {}

  /**
   * Reports the capture for a full snapshot.
   *
   * @returns the capture in progress or awaiting the composer, or undefined when there is none
   */
  snapshot(): DictationCapture | undefined {
    return this.#capture;
  }

  /**
   * Tells whether omp may still be using the microphone for a capture.
   *
   * @returns true from the start request until the capture ends
   */
  isLive(): boolean {
    return this.#capture !== undefined && this.#capture.state !== "ended";
  }

  /**
   * Asks omp to start a capture. Does nothing while another capture is in progress or its final
   * text still waits for the composer, so no text is ever lost.
   *
   * @returns resolves once omp records, or once the capture ended without recording
   */
  async start(): Promise<void> {
    if (this.#capture) {
      return;
    }

    // Lock the draft at once: the first start may take minutes while omp loads its speech model.
    const captureId = randomUUID();
    this.#isCancelled = false;
    this.#hasRecorded = false;
    this.#set({ captureId, state: "starting", text: "" });

    // omp refuses some starts, such as one with no input device, before it creates the capture, so
    // only this reply reports them. An end frame that came first has already settled the capture.
    try {
      await this.send({ type: "dictation_start", captureId }, DICTATION_TIMEOUT_MS);
    } catch (error) {
      // A timeout only stops waiting: omp may still open the microphone, so close it first.
      if (error instanceof RpcCommandError && error.code === "request_timeout") {
        await this.#release();
      }
      this.#finish(captureId, "", errorMessage(error));
    }
  }

  /**
   * Stops whatever omp still does for the capture, keeping the draft locked until omp answers.
   * omp ends a capture it created before it answers the stop, so its end frame settles the capture
   * first; with no capture there is no end frame, and the caller settles it.
   *
   * @returns resolves once omp answered the stop, or the stop failed
   */
  async #release(): Promise<void> {
    try {
      await this.send({ type: "dictation_stop" }, DICTATION_TIMEOUT_MS);
    } catch {
      this.logger.warn("Could not stop dictation.");
    }
  }

  /**
   * Asks omp to stop the capture and flush its transcription. A stop before recording cancels the
   * start, which shows no failure.
   *
   * @returns resolves once omp answered the stop
   */
  async stop(): Promise<void> {
    const capture = this.#capture;
    if (!capture || capture.state === "ended") {
      return;
    }
    if (capture.state === "starting") {
      this.#isCancelled = true;
    }

    // omp's end frame carries the text and any failure, so the reply adds nothing to show.
    await this.#release();
  }

  /**
   * Applies one of omp's dictation frames to the capture it names.
   *
   * @param event a frame from omp; frames other than dictation, or for another capture, are ignored
   */
  handle(event: OmpEvent): void {
    switch (event.type) {
      case "dictation_state": {
        const capture = this.#live(event.captureId);
        if (capture) {
          this.#hasRecorded ||= event.state === "recording";
          // Loudness belongs to the recording only, so it goes when the capture moves on.
          this.#set({
            ...capture,
            state: event.state,
            level: event.state === "recording" ? capture.level : undefined,
          });
        }

        return;
      }
      // Each preview holds the whole text so far and replaces the previous one.
      case "dictation_transcript": {
        const capture = this.#live(event.captureId);
        if (capture) {
          this.#set({ ...capture, text: event.text });
        }

        return;
      }
      // Loudness only tints the composer while recording; an equal reading, as in silence, sends nothing.
      case "dictation_levels": {
        const capture = this.#live(event.captureId);
        if (capture?.state === "recording" && capture.level !== event.level) {
          this.#set({ ...capture, level: event.level });
        }

        return;
      }
      case "dictation_end":
        this.#finish(event.captureId, event.text, event.error);

        return;
    }
  }

  /**
   * Retires an ended capture once the composer took its text.
   *
   * @param captureId the capture the composer names; any other value is ignored
   */
  applied(captureId: unknown): void {
    if (this.#capture?.state === "ended" && this.#capture.captureId === captureId) {
      this.#set(undefined);
    }
  }

  /**
   * Drops a capture that can no longer end, because the connection to omp is gone. A final text
   * that waits for the composer stays.
   */
  reset(): void {
    if (this.#capture && this.#capture.state !== "ended") {
      this.#set(undefined);
    }
  }

  /**
   * Drops the capture and any final text that waits for the composer, because the conversation it
   * belongs to is no longer on screen. omp itself ends a capture before it changes session.
   */
  clear(): void {
    if (this.#capture) {
      this.#set(undefined);
    }
  }

  /**
   * Ends a capture with its final text, showing at most one failure and none for a cancel.
   *
   * @param captureId the capture to end; one that already ended or is unknown is ignored
   * @param text the final text, possibly empty
   * @param error why the capture failed, if it did
   */
  #finish(captureId: string, text: string, error: string | undefined): void {
    if (!this.#live(captureId)) {
      return;
    }

    // A microphone that never recorded is reported differently from a recording that failed.
    if (error !== undefined && !this.#isCancelled) {
      this.notifier.error(
        this.#hasRecorded
          ? l10n.t("Dictation failed: {0}", error)
          : l10n.t("Microphone not available: {0}", error),
      );
    }

    // The text waits for the composer; with no text, the draft just unlocks.
    this.#set(text ? { captureId, state: "ended", text } : undefined);
  }

  /**
   * Finds the capture a frame names, while it can still change.
   *
   * @param captureId the capture a frame or reply names
   * @returns the capture when it is the current one and has not ended, otherwise undefined
   */
  #live(captureId: string): DictationCapture | undefined {
    const capture = this.#capture;

    return capture?.captureId === captureId && capture.state !== "ended" ? capture : undefined;
  }

  /**
   * Replaces the capture and publishes it.
   *
   * @param capture the new capture, or undefined when there is none
   */
  #set(capture: DictationCapture | undefined): void {
    this.#capture = capture;
    this.emit({ kind: "dictation", value: capture });
  }
}
