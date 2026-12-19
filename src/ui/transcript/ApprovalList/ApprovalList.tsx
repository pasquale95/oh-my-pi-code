// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { PendingApproval } from "../../../protocol/host-state";
import type { HostStore } from "../../state/store";
import { ApprovalCard } from "../ApprovalCard/ApprovalCard";

/**
 * Groups the permission questions the agent is blocked on. Most land
 * inside the tool card that caused them; this list is where the rest —
 * requests that cannot be tied to a visible action — wait for your
 * answer at the end of the transcript.
 *
 * @param props the approvals and store used to send their answers
 * @returns the approval list or null when empty
 */
export function ApprovalList({
  approvals,
  store,
}: {
  approvals: readonly PendingApproval[];
  store: HostStore;
}): ReactNode {
  // Omit the region when no approval needs an answer.
  if (approvals.length === 0) {
    return null;
  }

  // Bind each answer to its own request, including unmatched approvals.
  return (
    <div className="omp-approvals" role="region" aria-label={l10n.t("Pending approvals")}>
      {approvals.map((approval) => (
        <ApprovalCard
          key={approval.requestId}
          approval={approval}
          onAnswer={(value) =>
            store.sendIntent({ kind: "answerApproval", requestId: approval.requestId, value })
          }
          onCancel={() =>
            store.sendIntent({
              kind: "answerApproval",
              requestId: approval.requestId,
              cancelled: true,
            })
          }
          onOpenFile={(path) => store.sendIntent({ kind: "openFile", path })}
        />
      ))}
    </div>
  );
}
