// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useRef, useState, type ReactNode } from "react";
import type { PendingGenericRequest } from "../../../protocol/host-state";
import { useRequestFocus } from "../hooks/use-request-focus";
import { RequestHeader } from "../RequestHeader/RequestHeader";

/**
 * The card shown when the agent asks you to type something back: a
 * title, a text field (or a larger editor for multi-line answers),
 * prefilled with the draft the agent supplied, if any. The field takes
 * focus when the card appears, unless you are typing elsewhere.
 *
 * @param request the input or editor request to render
 * @param onSubmit receives the submitted text
 * @param onCancel handles request cancellation
 * @returns the rendered text request
 */
export function TextRequest({
  request,
  onSubmit,
  onCancel,
}: {
  request: Extract<PendingGenericRequest, { method: "input" | "editor" }>;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}): ReactNode {
  // Start editor requests with their supplied draft and input requests empty.
  const [text, setText] = useState(request.method === "input" ? "" : (request.prefill ?? ""));
  const placeholder = request.method === "input" ? request.placeholder : undefined;
  const card = useRef<HTMLDivElement>(null);
  useRequestFocus(card, "textarea");

  // Render the generic form; the title is announced for assistive tech.
  return (
    <div
      ref={card}
      className="omp-generic-card"
      role="dialog"
      aria-label={request.title}
      onKeyDown={(event) => {
        // Claim Escape on the whole card, so it does not also cancel a pending question batch.
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <RequestHeader icon="edit" title={request.title} announce onCancel={onCancel} />
      <textarea
        className="omp-generic-textarea"
        value={text}
        placeholder={placeholder}
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          // Leave keys to the IME while it composes, so Enter accepts a candidate instead of submitting.
          if (event.nativeEvent.isComposing) {
            return;
          }
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            (request.method === "input" || event.metaKey || event.ctrlKey)
          ) {
            // An editor keeps plain Enter for new lines; an input is one line, so Enter submits.
            event.preventDefault();
            onSubmit(text);
          }
        }}
      />
      <div className="omp-generic-actions">
        <p className="omp-generic-hint">
          {request.method === "input"
            ? l10n.t("Enter to submit · Esc to cancel")
            : l10n.t("Ctrl/Cmd+Enter to submit · Esc to cancel")}
        </p>
        <button type="button" className="omp-primary-button" onClick={() => onSubmit(text)}>
          {l10n.t("Submit")}
        </button>
      </div>
    </div>
  );
}
