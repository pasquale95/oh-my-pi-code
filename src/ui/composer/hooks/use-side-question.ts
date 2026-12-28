// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { BtwTopic } from "../../../protocol/omp";
import { usePaneEvents } from "../../components/hooks/use-pane-events";
import type { HostStore } from "../../state/store";
import { useHostSelector } from "../../state/use-host-selector";
import type { MessageInputHandle } from "../helpers/message-editor";
import { isAnyTopicRunning, isTopicRunning } from "../helpers/side-questions";

const EMPTY_TOPICS: readonly BtwTopic[] = [];

// An open topic's boundary: its popup and chip, the input, Send or Stop, and the side-questions
// button with its picker. A press anywhere else, another dock control included, leaves the topic.
const BOUNDARY = [
  ".omp-side-question-popover",
  ".omp-side-question-chip",
  ".omp-input-wrap",
  ".omp-send-button",
  ".omp-side-questions-trigger",
  ".omp-side-question-picker",
].join(", ");

/**
 * Selects only what the composer shows of side questions, as plain values, so answer tokens
 * render the open topic's popup and not the composer.
 *
 * @param snapshot the rendered host snapshot
 * @returns the open topic's id and question, whether it answers, and whether any topic answers
 */
function selectSideQuestion(snapshot: HostSnapshot | undefined) {
  const topics = snapshot?.btwTopics ?? EMPTY_TOPICS;
  const topic = topics.find((candidate) => candidate.id === snapshot?.btwOpenTopicId);

  return {
    topicId: topic?.id,
    question: topic?.question,
    isTopicRunning: topic !== undefined && isTopicRunning(topic),
    isAnyRunning: isAnyTopicRunning(topics),
  };
}

/**
 * Tells whether an event target lies inside an open topic's boundary.
 *
 * @param target the event target
 * @returns whether the target is the popup, the chip, the input, Send or Stop, or the topic picker
 */
function isInBoundary(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(BOUNDARY) !== null;
}

/**
 * Owns the composer's side-question interaction. The open topic is host-owned, so a reload opens
 * it again and the host closes it on a session change or a subagent view. A press outside the
 * topic's boundary returns the composer to the main agent while the answer keeps running.
 *
 * @param store the host store holding the topics and receiving the intents
 * @param inputRef the composer input, which keeps focus after a close
 * @returns the open topic's figures, the picker request the dock opens its picker on, and the
 * actions and Escape handler of the topic's boundary
 */
export function useSideQuestion(store: HostStore, inputRef: RefObject<MessageInputHandle | null>) {
  const selected = useHostSelector(store, selectSideQuestion);
  const { topicId } = selected;
  const isTopicMode = topicId !== undefined;
  // `/btw` alone bumps the request, which the dock answers by opening its topic picker.
  const [pickerRequest, setPickerRequest] = useState(0);
  const pane = usePaneEvents();
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  /**
   * Hands focus to Close before either focused Stop is removed or replaced by Send.
   *
   * @param button the Stop control in the popup or the dock
   * @returns cleanup to run before the Stop control changes
   */
  const stopButtonRef = useCallback(
    (button: HTMLButtonElement | null) => {
      if (!button) {
        return;
      }

      return () => {
        if (document.activeElement === button && store.getSnapshot()?.btwOpenTopicId === topicId) {
          closeButtonRef.current?.focus({ preventScroll: true });
        }
      };
    },
    [store, topicId],
  );

  /**
   * Closes the topic from inside the composer, keeping focus there for the main draft.
   */
  const closeTopic = () => {
    store.sendIntent({ kind: "setBtwOpenTopic" });
    inputRef.current?.focus();
  };

  useEffect(() => {
    if (!isTopicMode) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!isInBoundary(event.target) && pane.reacts(event.target)) {
        store.sendIntent({ kind: "setBtwOpenTopic" });
      }
    };
    document.addEventListener("pointerdown", onPointerDown);

    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [isTopicMode, pane, store]);

  /**
   * Handles Escape anywhere in an open topic's boundary: it stops a running answer, else closes the
   * topic. An Escape an inner popover already used is left alone.
   *
   * @param event the key event bubbling to the composer root
   */
  const onBoundaryKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (
      topicId === undefined ||
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      !isInBoundary(event.target)
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (selected.isTopicRunning) {
      store.cancelBtw(topicId);
    } else {
      closeTopic();
    }
  };

  return {
    ...selected,
    isTopicMode,
    pickerRequest,
    openPicker: () => setPickerRequest((request) => request + 1),
    closeTopic,
    focusInput: () => inputRef.current?.focus(),
    closeButtonRef,
    stopButtonRef,
    onBoundaryKeyDown,
  };
}
