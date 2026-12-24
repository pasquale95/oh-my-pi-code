// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { PendingGenericRequest } from "../../../protocol/host-state";
import { RequestHeader } from "../RequestHeader/RequestHeader";

/**
 * The card shown when the agent asks a yes/no question: the question,
 * its context, and Confirm/Cancel buttons. Confirming lets the agent
 * proceed; cancelling answers no.
 *
 * @param request the confirmation request to present
 * @param onConfirm sends the user's confirmation choice
 * @returns the confirmation request card
 */
export function ConfirmRequest({
  request,
  onConfirm,
}: {
  request: Extract<PendingGenericRequest, { method: "confirm" }>;
  onConfirm: (confirmed: boolean) => void;
}): ReactNode {
  return (
    <div className="omp-generic-card" role="alertdialog" aria-label={request.title}>
      <RequestHeader icon="question" title={request.title} />
      <div className="omp-generic-detail" tabIndex={0}>
        {request.message}
      </div>
      <div className="omp-generic-actions">
        <button type="button" className="omp-secondary-button" onClick={() => onConfirm(false)}>
          {l10n.t("Cancel")}
        </button>
        <button type="button" className="omp-primary-button" onClick={() => onConfirm(true)}>
          {l10n.t("Confirm")}
        </button>
      </div>
    </div>
  );
}
