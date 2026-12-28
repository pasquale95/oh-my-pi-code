// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { isRecord } from "../../../protocol/json";
import type { SessionEntry } from "../../../protocol/omp";
import { contentToText } from "../helpers/content-to-text";
import { handleMarkdownLink } from "../helpers/markdown-link";
import { MarkdownBlock } from "../MarkdownBlock/MarkdownBlock";
import { OperationIcon } from "../OperationIcon/OperationIcon";

/**
 * Marks the point where omp replaced history with a summary, after a
 * compaction or when the conversation left a branch, and lets the reader open
 * that summary.
 *
 * @param entry the compaction or branch summary entry the transcript store emitted
 * @param onOpenFile opens a Markdown file reference in the editor
 * @returns the timeline card, or a plain marker when omp saved no summary text
 */
export function CompactionEvent({
  entry,
  onOpenFile,
}: {
  entry: Extract<SessionEntry, { type: "custom_message" }>;
  onOpenFile?: (path: string, line?: number) => void;
}): ReactNode {
  // Title the card after what replaced the history.
  const method = isRecord(entry.details) ? entry.details.method : undefined;
  let title = l10n.t("Context compacted");
  if (method === "handoff") {
    title = l10n.t("Handoff");
  } else if (method === "branch") {
    title = l10n.t("Branch summarized");
  }
  const summary = contentToText(entry.content).trim();

  // Keep the notice disclosure closed so the card stays one quiet line.
  return (
    <div
      className="omp-message-row"
      data-role="compaction"
      onClick={(event) => handleMarkdownLink(event, onOpenFile)}
    >
      <div className="omp-operation" data-omp-card-state="neutral">
        <OperationIcon icon="fold" label={title} />
        {summary ? (
          <details className="omp-tool-details">
            <summary className="omp-operation-heading">
              <span className="omp-thinking-label">{title}</span>
              <span className="omp-thinking-chev" aria-hidden />
            </summary>
            <div className="omp-message-body omp-tool-io omp-notice-body omp-compaction-body">
              <MarkdownBlock text={summary} />
            </div>
          </details>
        ) : (
          <span className="omp-thinking omp-thinking-label">{title}</span>
        )}
      </div>
    </div>
  );
}
