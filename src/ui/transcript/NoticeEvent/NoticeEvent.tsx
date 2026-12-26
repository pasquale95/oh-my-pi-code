// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useState, type ReactNode } from "react";
import type { NoticeDetails } from "../../../protocol/host-state";
import type { SessionEntry } from "../../../protocol/omp";
import { Icon } from "../../components/Icon/Icon";
import { contentToText } from "../helpers/content-to-text";
import { handleMarkdownLink } from "../helpers/markdown-link";
import { OperationIcon } from "../OperationIcon/OperationIcon";
import { ThinkingBody } from "../ThinkingBody/ThinkingBody";

// The icon of each notice source.
const NOTICE_ICONS: Record<NoticeDetails["kind"], string> = {
  command: "terminal",
  error: "error",
  notification: "bell",
};

/**
 * Names a notice's source for its heading and accessible label.
 *
 * @param kind what produced the notice
 * @returns the translated notice label
 */
function noticeLabel(kind: NoticeDetails["kind"]): string {
  switch (kind) {
    case "command":
      return l10n.t("Command output");
    case "error":
      return l10n.t("Error");
    case "notification":
      return l10n.t("Notification");
  }
}

/**
 * Shows a notice the extension added outside the conversation: a slash
 * command's reply, an extension failure, or a plugin notification.
 *
 * @param entry the notice entry the transcript store emitted
 * @param onOpenFile opens a Markdown file reference in the editor
 * @returns the timeline card
 */
export function NoticeEvent({
  entry,
  onOpenFile,
}: {
  entry: Extract<SessionEntry, { type: "custom_message" }>;
  onOpenFile?: (path: string, line?: number) => void;
}): ReactNode {
  const [isExpanded, setExpanded] = useState(false);

  // The host creates these entries, so their details always carry a kind.
  const details = entry.details as NoticeDetails;
  const text = contentToText(entry.content);
  const label = noticeLabel(details.kind);
  const tone = details.kind === "error" ? "error" : details.level;

  // Notices open. Command output shows in full; other long notices show a five-line window with its expand control.
  return (
    <div
      className="omp-message-row"
      data-role="notice"
      onClick={(event) => handleMarkdownLink(event, onOpenFile)}
    >
      <div className="omp-operation" data-omp-card-state="neutral" data-notice-tone={tone}>
        <OperationIcon
          icon={NOTICE_ICONS[details.kind]}
          label={
            details.level && details.level !== "info"
              ? l10n.t(
                  "{0}: {1}",
                  label,
                  details.level === "warning" ? l10n.t("Warning") : l10n.t("Error"),
                )
              : label
          }
        />
        <details className="omp-tool-details" open>
          <summary className="omp-operation-heading">
            <span className="omp-thinking-label">
              {label}
              {tone === "error" ? <Icon name="stop-circle" /> : null}
              {tone === "warning" ? <Icon name="warning" /> : null}
            </span>
            <span className="omp-thinking-chev" aria-hidden />
          </summary>
          <ThinkingBody
            texts={[text]}
            section="notice"
            previewLines={details.kind === "command" ? null : undefined}
            expanded={isExpanded}
            onExpandedChange={setExpanded}
          />
        </details>
      </div>
    </div>
  );
}
