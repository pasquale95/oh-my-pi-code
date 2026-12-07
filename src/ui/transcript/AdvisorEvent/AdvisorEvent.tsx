// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { memo, useMemo, type ReactNode } from "react";
import { isRecord } from "../../../protocol/json";
import type { AdvisorNote, SessionEntry } from "../../../protocol/omp";
import { Icon } from "../../components/Icon/Icon";
import { handleMarkdownLink } from "../helpers/markdown-link";
import { useSyntaxThemeRevision } from "../rendering/highlight";
import { renderMarkdown } from "../rendering/markdown";

type AdvisorEntry = Extract<SessionEntry, { type: "custom_message" }>;
// A batch's highest severity adds a plain note to omp's own note severities.
type AdvisorSeverity = AdvisorNote["severity"] | "note";

/**
 * Names a note's severity for its source line.
 *
 * @param severity the note's severity, with omp's nit shown as a plain note
 * @returns the translated severity name
 */
function severityLabel(severity: AdvisorSeverity): string {
  switch (severity) {
    case "blocker":
      return l10n.t("Blocker");
    case "concern":
      return l10n.t("Concern");
    default:
      return l10n.t("Note");
  }
}

/**
 * Shows adjacent advisor batches as one compact timeline disclosure.
 *
 * Grouped entries and the file-open callback keep their references across unrelated
 * tool and worker updates, so this event skips rendering until its own advice changes.
 *
 * @param entries consecutive visible advisor messages
 * @param onOpenFile opens a file reference in the editor
 * @returns the expandable advice event
 */
export const AdvisorEvent = memo(function AdvisorEvent({
  entries,
  onOpenFile,
}: {
  entries: readonly AdvisorEntry[];
  onOpenFile?: (path: string, line?: number) => void;
}): ReactNode {
  // Prefer omp's structured notes over its agent-facing advisory XML envelope.
  const notes = useMemo(
    () =>
      entries.flatMap((entry): AdvisorNote[] => {
        const details = isRecord(entry.details) ? entry.details : undefined;
        const parsed: AdvisorNote[] = [];
        if (Array.isArray(details?.notes)) {
          for (const value of details.notes) {
            if (!isRecord(value) || typeof value.note !== "string" || !value.note.trim()) {
              continue;
            }
            parsed.push({
              note: value.note,
              advisor: typeof value.advisor === "string" ? value.advisor : undefined,
              severity:
                value.severity === "nit" ||
                value.severity === "concern" ||
                value.severity === "blocker"
                  ? value.severity
                  : undefined,
            });
          }
        }
        if (parsed.length > 0) {
          return parsed;
        }
        const text =
          typeof entry.content === "string"
            ? entry.content
            : entry.content
                .filter((part) => part.type === "text")
                .map((part) => part.text)
                .join("\n");

        return [{ note: text }];
      }),
    [entries],
  );
  const severity: AdvisorSeverity = notes.some((note) => note.severity === "blocker")
    ? "blocker"
    : notes.some((note) => note.severity === "concern")
      ? "concern"
      : "note";
  // A theme change renders again so code takes the new colors.
  const syntaxThemeRevision = useSyntaxThemeRevision();
  const rendered = useMemo(
    () => notes.map((note) => ({ __html: renderMarkdown(note.note) })),
    [notes, syntaxThemeRevision],
  );

  // Use the existing rail and native disclosure; only blockers open initially.
  return (
    <div
      className="omp-message-row"
      data-role="advisor"
      onClick={(event) => handleMarkdownLink(event, onOpenFile)}
    >
      <div className="omp-operation" data-omp-card-state="neutral" data-advisor-severity={severity}>
        <span
          className="omp-operation-dot"
          role="img"
          aria-label={l10n.t("Advisor: {0}", severityLabel(severity))}
        />
        <details className="omp-tool-details omp-advisor" open={severity === "blocker"}>
          <summary className="omp-operation-heading">
            <span className="omp-tool-name">{l10n.t("Advisor")}</span>
            {severity === "blocker" ? <Icon name="stop-circle" /> : null}
            {severity === "concern" ? <Icon name="warning" /> : null}
            {notes.length > 1 ? (
              <span className="omp-advisor-count">{l10n.t("{0} notes", notes.length)}</span>
            ) : null}
            <span className="omp-thinking-chev" aria-hidden />
          </summary>
          <div className="omp-message-body omp-tool-io omp-notice-body">
            {notes.map((note, index) => (
              <div className="omp-advisor-note" key={index}>
                {note.advisor || notes.length > 1 ? (
                  <div className="omp-advisor-source">
                    {note.advisor ?? l10n.t("Advisor")} · {severityLabel(note.severity ?? "note")}
                  </div>
                ) : null}
                {/* biome-ignore lint: sanitized by renderMarkdown before reaching innerHTML */}
                <div dangerouslySetInnerHTML={rendered[index]} />
              </div>
            ))}
          </div>
        </details>
      </div>
    </div>
  );
});
