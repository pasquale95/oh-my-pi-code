// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useCallback, type ReactNode } from "react";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { BtwTopic } from "../../../protocol/omp";
import { Icon } from "../../components/Icon/Icon";
import type { HostStore } from "../../state/store";
import { useHostSelector } from "../../state/use-host-selector";
import { SideQuestionPicker } from "../SideQuestionPicker/SideQuestionPicker";

const EMPTY_TOPICS: readonly BtwTopic[] = [];

/**
 * The dock button that lists the side-question topics, with the picker it opens. It counts the
 * topics and spins while one of them is answering; it appears once the session has a topic, while
 * `/btw` alone opens the picker even without one.
 *
 * @param store the host store holding the topics the picker lists
 * @param count how many topics the session has
 * @param isRunning whether a side question is answering
 * @param isOpen whether the topic picker is open
 * @param onToggle opens or closes the topic picker
 * @param onClose closes the topic picker
 * @param onPick opens the topic with this id
 * @returns the side-questions button and its open picker
 */
export function SideQuestionsControl({
  store,
  count,
  isRunning,
  isOpen,
  onToggle,
  onClose,
  onPick,
}: {
  store: HostStore;
  count: number;
  isRunning: boolean;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
  onPick: (recordId: string) => void;
}): ReactNode {
  // Only an open picker follows the topics, so answer tokens leave a closed control alone.
  const selectTopics = useCallback(
    (snapshot: HostSnapshot | undefined) =>
      isOpen ? (snapshot?.btwTopics ?? EMPTY_TOPICS) : EMPTY_TOPICS,
    [isOpen],
  );
  const topics = useHostSelector(store, selectTopics);

  // The count is visible; the label says the same in words, with the answer in progress.
  const label = isRunning
    ? count === 1
      ? l10n.t("1 side question, answering")
      : l10n.t("{0} side questions, one answering", count)
    : count === 1
      ? l10n.t("1 side question")
      : l10n.t("{0} side questions", count);

  return (
    <>
      {count > 0 ? (
        <button
          type="button"
          className="omp-dock-chip omp-side-questions-trigger"
          aria-label={label}
          title={label}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          onClick={onToggle}
        >
          <Icon name="comment-discussion" />
          <span aria-hidden>{count}</span>
          {isRunning ? <Icon name="loading" spin /> : null}
        </button>
      ) : null}
      {isOpen ? <SideQuestionPicker topics={topics} onPick={onPick} onClose={onClose} /> : null}
    </>
  );
}
