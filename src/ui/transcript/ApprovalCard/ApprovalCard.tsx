// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { PendingApproval } from "../../../protocol/host-state";
import { Icon } from "../../components/Icon/Icon";
import { splitApprovalTitle } from "../helpers/approval-title";

/**
 * One permission question from the agent: what it wants to do, the
 * command or file involved, and one button per choice omp offers. The
 * agent stays paused until one is pressed or the card is dismissed with its
 * close button or Escape; the buttons lock after the first answer so a
 * double click sends a single one. A plan approval also opens its plan file,
 * so the plan can be read in full and edited before it is approved.
 *
 * @param props the approval, its answer, dismiss and file-open callbacks
 * @returns the approval card
 */
export function ApprovalCard({
  approval,
  onAnswer,
  onCancel,
  onOpenFile,
}: {
  approval: PendingApproval;
  onAnswer: (value: string) => void;
  onCancel: () => void;
  onOpenFile: (path: string) => void;
}): ReactNode {
  // Lock every button once an answer has been sent.
  const [answered, setAnswered] = useState(false);
  const cancel = (): void => {
    setAnswered(true);
    onCancel();
  };

  // Keep bash command lines together while rendering all content as text.
  const { toolLine, detailLines, command } = splitApprovalTitle(approval.title);
  const { planFilePath } = approval;
  const input = useRef<HTMLPreElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  // Measure the unpadded text even when its container is clipped. A single
  // command line may wrap across several rows in a narrow sidebar.
  useLayoutEffect(() => {
    const element = input.current;
    if (!element) {
      return;
    }
    const measure = () => {
      const lineHeight = parseFloat(getComputedStyle(element).lineHeight);
      const needsToggle = lineHeight > 0 && element.scrollHeight > lineHeight * 4 + 1;
      setOverflows(needsToggle);
      if (!needsToggle) {
        setExpanded(false);
      }
    };
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      return () => observer.disconnect();
    }
  }, [command]);

  return (
    <div
      className="omp-approval-card"
      role="alertdialog"
      aria-label={toolLine}
      data-omp-request-id={approval.requestId}
      onKeyDown={(event) => {
        // Claim Escape so it does not also cancel a pending question batch.
        if (event.key === "Escape" && !event.nativeEvent.isComposing && !answered) {
          event.preventDefault();
          cancel();
        }
      }}
    >
      <div className="omp-approval-header">
        <div className="omp-approval-summary">
          <div className="omp-approval-title">
            <Icon name="shield" />
            {toolLine}
          </div>
          {/* A plan approval hides the plan preview; Open plan shows it in full. */}
          {detailLines.length > 0 && planFilePath === undefined ? (
            <div className="omp-approval-detail">
              {detailLines.map((line, index) => (
                <div key={index}>{line}</div>
              ))}
            </div>
          ) : null}
        </div>
        <button
          type="button"
          className="omp-icon-button"
          aria-label={l10n.t("Cancel")}
          title={l10n.t("Cancel")}
          disabled={answered}
          onClick={cancel}
        >
          <Icon name="close" />
        </button>
      </div>
      {command !== undefined ? (
        <div className="omp-approval-panel">
          <pre ref={input} className="omp-approval-command" data-collapsed={overflows && !expanded}>
            <code>{command}</code>
          </pre>
          {overflows ? (
            <button
              type="button"
              className="omp-approval-expand"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? l10n.t("Collapse") : l10n.t("Expand")}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="omp-approval-actions">
        {approval.options.map((option, index) => [
          // Opening the plan answers nothing, so the approval keeps waiting for a choice.
          index === 1 && planFilePath !== undefined ? (
            <button
              key="open-plan"
              type="button"
              className="omp-secondary-button"
              onClick={() => onOpenFile(planFilePath)}
            >
              {l10n.t("Open plan")}
            </button>
          ) : null,
          <button
            key={option}
            type="button"
            className={
              option === "Approve" || option === "Approve Once" || option === "Approve and execute"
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
          </button>,
        ])}
      </div>
    </div>
  );
}
