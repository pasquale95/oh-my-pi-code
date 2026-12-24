// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useId, useRef, type ReactNode } from "react";
import type { PendingGenericRequest } from "../../../protocol/host-state";
import { Icon } from "../../components/Icon/Icon";
import { useRequestFocus } from "../hooks/use-request-focus";
import { RequestHeader } from "../RequestHeader/RequestHeader";

/**
 * The card shown when the agent asks you to pick from a list: a title
 * and a list of choices, with a close button to cancel instead. The first line
 * of a longer title is the heading and the rest shows below it. The first
 * choice takes focus when the card appears; arrow keys move between choices,
 * Enter picks one and Escape cancels. Picking one answers the request immediately.
 *
 * @param request the select request to present
 * @param onSelect sends the selected option
 * @param onCancel cancels the request
 * @returns the select request card
 */
export function SelectRequest({
  request,
  onSelect,
  onCancel,
}: {
  request: Extract<PendingGenericRequest, { method: "select" }>;
  onSelect: (value: string) => void;
  onCancel: () => void;
}): ReactNode {
  // Focus the first choice so the list works from the keyboard, and hand focus back when it closes.
  const card = useRef<HTMLDivElement>(null);
  useRequestFocus(card, ".omp-generic-choice");

  // omp sends a long explanation as extra lines of the title.
  const idPrefix = useId();
  const detailId = `${idPrefix}-detail`;
  const [heading = "", ...rest] = request.title.split(/\r?\n/);
  const rawDetail = rest.join("\n").replace(/^(?:[ \t]*\n)+/, "");
  const detail = rawDetail.trim() ? rawDetail : "";

  return (
    <div
      ref={card}
      className="omp-generic-card"
      role="dialog"
      aria-label={heading}
      aria-describedby={detail ? detailId : undefined}
      onKeyDown={(event) => {
        // Claim Escape so it does not also cancel a pending question batch.
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <RequestHeader icon="list-selection" title={heading} onCancel={onCancel} />
      {detail ? (
        <div id={detailId} className="omp-generic-detail" tabIndex={0}>
          {detail}
        </div>
      ) : null}
      <div
        className="omp-generic-options"
        onKeyDown={(event) => {
          // Move focus between choices, wrapping at both ends.
          const choices = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>(".omp-generic-choice"),
          );
          const current = choices.indexOf(document.activeElement as HTMLButtonElement);
          const target =
            event.key === "ArrowDown"
              ? (current + 1) % choices.length
              : event.key === "ArrowUp"
                ? (current - 1 + choices.length) % choices.length
                : event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? choices.length - 1
                    : undefined;
          if (target !== undefined) {
            event.preventDefault();
            choices[target]?.focus();
          }
        }}
      >
        {request.options.map((option, index) => {
          const description = request.optionDetails?.[index]?.description;
          const labelId = description ? `${idPrefix}-option-${index}-label` : undefined;
          const descriptionId = description ? `${idPrefix}-option-${index}-description` : undefined;

          return (
            <button
              key={option}
              type="button"
              className="omp-ask-option omp-generic-choice"
              aria-labelledby={labelId}
              aria-describedby={descriptionId}
              onClick={() => onSelect(option)}
            >
              <span className="omp-ask-option-body">
                <span id={labelId}>{option}</span>
                {description ? (
                  <span id={descriptionId} className="omp-ask-option-description">
                    {description}
                  </span>
                ) : null}
              </span>
              <Icon name="chevron-right" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
