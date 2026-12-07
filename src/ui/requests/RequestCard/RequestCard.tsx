// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ReactNode } from "react";
import type { PendingGenericRequest } from "../../../protocol/host-state";
import { ConfirmRequest } from "../ConfirmRequest/ConfirmRequest";
import { SelectRequest } from "../SelectRequest/SelectRequest";
import { TextRequest } from "../TextRequest/TextRequest";

/**
 * Decides which form one of the agent's requests gets — a choice
 * list, a yes/no question, or a text field — based on what it asked
 * for, and wires that form's answer back to the host.
 *
 * @param props the request and its answer callback
 * @returns the request form
 */
export function RequestCard({
  request,
  onAnswer,
}: {
  request: PendingGenericRequest;
  onAnswer: (answer: { value: string } | { confirmed: boolean } | { cancelled: true }) => void;
}): ReactNode {
  // Select the request-specific control while keeping one navigable request root.
  let form: ReactNode = null;
  switch (request.method) {
    case "select":
      form = (
        <SelectRequest
          request={request}
          onSelect={(value) => onAnswer({ value })}
          onCancel={() => onAnswer({ cancelled: true })}
        />
      );
      break;
    case "confirm":
      form = (
        <ConfirmRequest request={request} onConfirm={(confirmed) => onAnswer({ confirmed })} />
      );
      break;
    case "input":
    case "editor":
      form = (
        <TextRequest
          request={request}
          onSubmit={(value) => onAnswer({ value })}
          onCancel={() => onAnswer({ cancelled: true })}
        />
      );
      break;
  }

  return <div data-omp-request-id={request.requestId}>{form}</div>;
}
