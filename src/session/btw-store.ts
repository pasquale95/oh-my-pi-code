// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { LoggerPort } from "../ports/platform";
import type { HostDelta } from "../protocol/host-state";
import type { BtwTopic, BtwTurn } from "../protocol/omp";

/**
 * Owns the side questions (/btw) of the current session. They are kept apart
 * from the transcript: no frame of a side question reaches main-session state.
 */
export class BtwStore {
  // Topics newest first by opening time.
  #topics: readonly BtwTopic[] = [];
  // The topic whose popup is open; host-owned so a reloaded webview opens it again.
  #openTopicId: string | undefined;

  /**
   * Creates an empty store.
   *
   * @param emit publishes state deltas
   * @param logger records frames that name no known topic
   */
  constructor(
    private readonly emit: (delta: HostDelta) => void,
    private readonly logger: LoggerPort,
  ) {}

  /**
   * Adds the topics omp saved for the session. A topic a live frame already
   * delivered is newer than its saved copy and stays as it is.
   *
   * @param records the saved topics, in any order
   */
  load(records: readonly BtwTopic[]): void {
    // Keep every live topic; only unknown ids come from history.
    const known = new Set(this.#topics.map((topic) => topic.id));
    const added = records.filter((record) => !known.has(record.id));
    if (added.length > 0) {
      this.#publish([...this.#topics, ...added]);
    }
  }

  /**
   * Stores a topic omp reported, replacing any earlier copy of the same id.
   *
   * @param record the whole topic as omp wrote it
   */
  applyRecord(record: BtwTopic): void {
    this.#put(record);
  }

  /**
   * Appends streamed text to the latest turn of a topic.
   *
   * @param recordId the topic the text belongs to
   * @param delta the text to append to the answer
   */
  applyDelta(recordId: string, delta: string): void {
    // A delta for a topic this store never saw has nothing to extend.
    const topic = this.#topics.find((candidate) => candidate.id === recordId);
    if (!topic) {
      this.logger.warn("Ignoring a side-question delta for an unknown topic.");

      return;
    }
    this.#put(withLatestTurn(topic, (turn) => ({ ...turn, answer: turn.answer + delta })));
  }

  /**
   * Marks every running question interrupted, keeping its partial answer, for a CLI that can no
   * longer finish it. Always publishes every topic, since a held update may have been dropped.
   */
  interrupt(): void {
    const now = Date.now();
    this.#publish(
      this.#topics.map((topic) =>
        latestTurn(topic).status === "running"
          ? withLatestTurn(topic, (turn) => ({ ...turn, status: "interrupted", updatedAt: now }))
          : topic,
      ),
    );
  }

  /**
   * Opens the popup of a known topic, or closes the open one.
   *
   * @param recordId the topic to open; undefined to close the popup
   */
  setOpenTopic(recordId: string | undefined): void {
    // Only a topic this store holds can be on screen.
    if (recordId !== undefined && !this.#topics.some((topic) => topic.id === recordId)) {
      this.logger.warn("Ignoring a side-question popup for an unknown topic.");

      return;
    }
    if (recordId !== this.#openTopicId) {
      this.#openTopicId = recordId;
      this.emit({ kind: "btwOpenTopic", value: recordId });
    }
  }

  /**
   * Drops every topic and closes the popup, for a session that was left.
   */
  reset(): void {
    if (this.#topics.length > 0) {
      this.#publish([]);
    }
  }

  /**
   * Reports the topics of the current session.
   *
   * @returns the topics, newest first
   */
  snapshot(): readonly BtwTopic[] {
    return this.#topics;
  }

  /**
   * Reports the topic whose popup is open.
   *
   * @returns the topic id, or undefined when no popup is open
   */
  openTopicId(): string | undefined {
    return this.#openTopicId;
  }

  /**
   * Stores one topic, replacing any copy of the same id, and sends only that topic.
   *
   * @param topic the whole topic as it now stands
   */
  #put(topic: BtwTopic): void {
    this.#topics = [
      ...this.#topics.filter((candidate) => candidate.id !== topic.id),
      topic,
    ].toSorted((a, b) => b.createdAt - a.createdAt);
    this.emit({ kind: "btwTopic", value: topic });
  }

  /**
   * Keeps the topics newest first and tells the webview.
   *
   * @param topics the new topics, in any order
   */
  #publish(topics: readonly BtwTopic[]): void {
    this.#topics = topics.toSorted((a, b) => b.createdAt - a.createdAt);
    this.emit({ kind: "btwTopics", value: this.#topics });

    // A topic that is gone takes its popup with it.
    if (
      this.#openTopicId !== undefined &&
      !topics.some((topic) => topic.id === this.#openTopicId)
    ) {
      this.setOpenTopic(undefined);
    }
  }
}

/**
 * Reports the turn a topic is answering now: the last follow-up, else the opening turn.
 *
 * @param topic the topic to read
 * @returns its latest turn
 */
function latestTurn(topic: BtwTopic): BtwTurn {
  return topic.followUps?.at(-1) ?? topic;
}

/**
 * Changes the latest turn of a topic, leaving earlier turns alone.
 *
 * @param topic the topic to change
 * @param update builds the new latest turn from the current one
 * @returns the changed topic
 */
function withLatestTurn(topic: BtwTopic, update: (turn: BtwTurn) => BtwTurn): BtwTopic {
  const last = topic.followUps?.at(-1);
  if (last) {
    return { ...topic, followUps: topic.followUps?.with(-1, update(last)) };
  }

  return { ...topic, ...update(topic) };
}
