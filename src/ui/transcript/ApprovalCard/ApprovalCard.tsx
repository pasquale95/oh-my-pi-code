// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { PendingApproval } from "../../../protocol/host-state";
import { Icon } from "../../components/Icon/Icon";
import { ExpandCollapseButton } from "../ExpandCollapseButton/ExpandCollapseButton";
import { splitApprovalTitle } from "../helpers/approval-title";
import { TranscriptPreferencesContext } from "../helpers/transcript-preferences";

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

  // Keep input lines together while rendering all content as text.
  const {
    toolLine,
    detailLines,
    metas,
    input: inputBlock,
    trailingLines,
  } = splitApprovalTitle(approval.title);
  const { planFilePath } = approval;
  // A plan approval hides its preview; parsed metadata and input go with it.
  const showInput = planFilePath === undefined;
  const preferences = useContext(TranscriptPreferencesContext);
  const collapsible = preferences.inputPreviewLines !== null;
  const previewLines = preferences.inputPreviewLines ?? 1;
  const input = useRef<HTMLPreElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  // Measure the unpadded text even when its container is clipped. A single
  // command line may wrap across several rows in a narrow sidebar. Only
  // overflow is re-measured; an explicit expansion survives resizes.
  useLayoutEffect(() => {
    const element = input.current;
    if (!element || !collapsible || !showInput) {
      setOverflows(false);
      return;
    }
    const measure = () => {
      const lineHeight = parseFloat(getComputedStyle(element).lineHeight);
      setOverflows(lineHeight > 0 && element.scrollHeight > lineHeight * previewLines + 1);
    };
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      return () => observer.disconnect();
    }
  }, [inputBlock?.text, collapsible, previewLines, showInput]);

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
      {showInput && metas.length > 0 ? (
        <div className="omp-approval-detail">
          {metas.map((meta, index) => (
            <div key={index}>
              <span>{meta.label}:</span> <code>{meta.value}</code>
            </div>
          ))}
        </div>
      ) : null}
      {showInput && inputBlock !== undefined ? (
        <div className="omp-approval-panel">
          <pre
            ref={input}
            className="omp-approval-command"
            data-collapsed={collapsible && overflows && !expanded}
            style={{ "--omp-approval-preview-lines": previewLines } as CSSProperties}
          >
            <code>{inputBlock.text}</code>
          </pre>
          {collapsible && overflows ? (
            <div className="omp-card-actions">
              <ExpandCollapseButton
                expanded={expanded}
                section="input"
                onToggle={() => setExpanded((value) => !value)}
              />
            </div>
          ) : null}
        </div>
      ) : null}
      {showInput && trailingLines.length > 0 ? (
        <div className="omp-approval-detail">
          {trailingLines.map((line, index) => (
            <div key={index}>{line}</div>
          ))}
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
