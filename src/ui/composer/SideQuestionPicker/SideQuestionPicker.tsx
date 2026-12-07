// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { BtwTopic } from "../../../protocol/omp";
import { Icon } from "../../components/Icon/Icon";
import { usePopover } from "../../components/hooks/use-popover";
import { formatAge } from "../../helpers/format-age";
import { latestTurn, statusLabel } from "../helpers/side-questions";

/**
 * Lists the side-question topics, newest first, so one can be reopened. Each row shows the
 * topic's opening question, its age, its follow-up count and, unless it completed, its status.
 *
 * @param topics the topics to list, newest first
 * @param onPick opens the topic with this id
 * @param onClose closes the picker after a pick or dismissal
 * @returns the picker
 */
export function SideQuestionPicker({
  topics,
  onPick,
  onClose,
}: {
  topics: readonly BtwTopic[];
  onPick: (recordId: string) => void;
  onClose: () => void;
}): ReactNode {
  const [selected, setSelected] = useState(0);
  const { ref, close } = usePopover<HTMLDivElement>(onClose);
  const listRef = useRef<HTMLDivElement>(null);
  const idPrefix = useId();
  const selectedClamped = Math.min(selected, Math.max(0, topics.length - 1));
  const activeOptionId = `${idPrefix}-option-${selectedClamped}`;

  // The listbox holds focus so its active option is announced; keys still bubble to the root.
  // With no topics there is no listbox, so focus stays on the root and no list is outlined.
  useEffect(() => {
    listRef.current?.focus();
  }, []);

  useEffect(() => {
    ref.current?.querySelector(`[data-selected="true"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  // A pick opens the topic and returns focus to the composer.
  const pick = (topic: BtwTopic): void => {
    onPick(topic.id);
    close("composer");
  };

  return (
    <div
      ref={ref}
      className="omp-popover omp-popover-body omp-session-tree-popover omp-side-question-picker"
      role="dialog"
      aria-label={l10n.t("Side questions")}
      tabIndex={-1}
      onKeyDown={(event) => {
        // Leave keys to the IME while it composes, so Enter accepts a candidate instead of picking.
        if (event.nativeEvent.isComposing) {
          return;
        }
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setSelected(topics.length ? (selectedClamped + 1) % topics.length : 0);
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          setSelected(topics.length ? (selectedClamped - 1 + topics.length) % topics.length : 0);
        } else if (event.key === "Enter") {
          event.preventDefault();
          const topic = topics[selectedClamped];
          if (topic) {
            pick(topic);
          }
        }
      }}
    >
      <div className="omp-control-header">
        <h2 className="omp-control-title">
          <Icon name="comment-discussion" />
          {l10n.t("Side questions")}
        </h2>
      </div>
      {topics.length === 0 ? (
        <div className="omp-popover-empty">{l10n.t("No side questions yet.")}</div>
      ) : (
        <div
          ref={listRef}
          className="omp-session-tree-list omp-side-question-list"
          role="listbox"
          aria-label={l10n.t("Side questions")}
          tabIndex={-1}
          aria-activedescendant={activeOptionId}
        >
          {topics.map((topic, index) => {
            const status = statusLabel(latestTurn(topic).status);
            const followUps = topic.followUps?.length ?? 0;

            return (
              <button
                key={topic.id}
                id={`${idPrefix}-option-${index}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={index === selectedClamped}
                className="omp-popover-row omp-side-question-row"
                title={topic.question}
                data-selected={index === selectedClamped}
                onMouseMove={() => setSelected(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(topic)}
              >
                <span className="omp-popover-label omp-session-tree-text">{topic.question}</span>
                {status ? <span className="omp-session-tree-chip">{status}</span> : null}
                {followUps > 0 ? (
                  <span className="omp-popover-value">
                    {followUps === 1 ? l10n.t("1 follow-up") : l10n.t("{0} follow-ups", followUps)}
                  </span>
                ) : null}
                <span className="omp-popover-value">{formatAge(topic.createdAt)}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
