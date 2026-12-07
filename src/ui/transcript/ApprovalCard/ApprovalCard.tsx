// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useState, type ReactNode } from "react";
import type { PendingApproval } from "../../../protocol/host-state";
import { Icon } from "../../components/Icon/Icon";
import { splitApprovalTitle } from "../helpers/approval-title";

/**
 * One permission question from the agent: what it wants to do, the
 * command or file involved, and one button per choice omp offers. The
 * agent stays paused until one is pressed; the buttons lock after the
 * first press so a double click sends a single answer.
 *
 * @param props the approval and its answer callback
 * @returns the approval card
 */
export function ApprovalCard({
  approval,
  onAnswer,
}: {
  approval: PendingApproval;
  onAnswer: (value: string) => void;
}): ReactNode {
  // Lock every button once an answer has been sent.
  const [answered, setAnswered] = useState(false);

  // Keep bash command lines together while rendering all content as text.
  const { toolLine, detailLines, command } = splitApprovalTitle(approval.title);
  return (
    <div
      className="omp-approval-card"
      role="alertdialog"
      aria-label={toolLine}
      data-omp-request-id={approval.requestId}
    >
      <div className="omp-approval-title">
        <Icon name="shield" />
        {toolLine}
      </div>
      {command !== undefined ? (
        <pre className="omp-approval-command">
          <code>{command}</code>
        </pre>
      ) : null}
      {detailLines.length > 0 ? (
        <div className="omp-approval-detail">
          {detailLines.map((line, index) => (
            <div key={index}>{line}</div>
          ))}
        </div>
      ) : null}
      <div className="omp-approval-actions">
        {approval.options.map((option) => (
          <button
            key={option}
            type="button"
            className={
              option === "Approve" || option === "Approve Once"
                ? "omp-primary-button"
                : "omp-secondary-button"
            }
            disabled={answered}
            onClick={() => {
              setAnswered(true);
              onAnswer(option);
            }}
          >
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}
