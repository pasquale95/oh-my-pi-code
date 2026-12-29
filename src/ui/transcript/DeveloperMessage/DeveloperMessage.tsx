// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { WireMessage } from "../../../protocol/omp";
import { contentToText } from "../helpers/content-to-text";
import { handleMarkdownLink } from "../helpers/markdown-link";
import { MarkdownBlock } from "../MarkdownBlock/MarkdownBlock";
import { OperationIcon } from "../OperationIcon/OperationIcon";

/**
 * Renders a reminder omp added to the conversation for the agent, always
 * collapsed so its text stays one click away.
 *
 * @param message the developer message to render
 * @param onOpenFile opens a Markdown file reference in the editor
 * @returns the developer message row
 */
export function DeveloperMessage({
  message,
  onOpenFile,
}: {
  message: Extract<WireMessage, { role: "developer" }>;
  onOpenFile?: (path: string, line?: number) => void;
}): ReactNode {
  // Reminders start closed and preserve the reader's disclosure choice.
  return (
    <div
      className="omp-message-row"
      data-role="developer"
      onClick={(event) => handleMarkdownLink(event, onOpenFile)}
    >
      <div className="omp-operation" data-omp-card-state="neutral">
        <OperationIcon icon="info" label={l10n.t("Reminder")} />
        <details className="omp-tool-details">
          <summary className="omp-operation-heading">
            <span className="omp-thinking-label">{l10n.t("Reminder")}</span>
            <span className="omp-thinking-chev" aria-hidden />
          </summary>
          <div className="omp-message-body omp-tool-io omp-notice-body">
            <MarkdownBlock text={contentToText(message.content)} />
          </div>
        </details>
      </div>
    </div>
  );
}
