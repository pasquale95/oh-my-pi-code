// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useRef, useState, type ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";
import type { HostStore } from "../../state/store";

/**
 * Shows the authoritative conversation title and owns its temporary inline rename draft.
 *
 * Enter or blur submits a nonblank changed title; Escape cancels without submitting.
 * Host title updates do not replace a draft that the user is already editing.
 *
 * @param sessionName the authoritative title, or undefined for an unnamed conversation
 * @param store the destination for explicit rename intents
 * @returns the title and rename affordance, or the active inline editor
 */
export function ConversationTitle({
  sessionName,
  store,
}: {
  sessionName?: string;
  store: HostStore;
}): ReactNode {
  // Keep editing state local so typing does not rerender the other header controls.
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const escapedRef = useRef(false);

  /**
   * Submits a changed title without replacing the host's authoritative name locally.
   */
  const commit = (): void => {
    // End the draft before forwarding a meaningful title change.
    setEditing(false);
    const title = draft.trim();
    if (title && title !== sessionName) {
      store.sendIntent({ kind: "renameSession", title });
    }
  };

  return (
    <div className="omp-header-title-group">
      {editing ? (
        <input
          className="omp-header-rename"
          value={draft}
          autoFocus
          aria-label={l10n.t("Conversation title")}
          title={l10n.t("Enter to rename, Esc to cancel")}
          placeholder={l10n.t("Untitled")}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            // Leave keys to the IME while it composes, so Enter accepts a candidate instead of renaming.
            if (event.nativeEvent.isComposing) {
              return;
            }
            if (event.key === "Enter") {
              commit();
            } else if (event.key === "Escape") {
              // Claim the key so it does not also cancel a pending question batch.
              event.preventDefault();
              escapedRef.current = true;
              setEditing(false);
            }
          }}
          onBlur={() => {
            if (!escapedRef.current) {
              commit();
            } else {
              escapedRef.current = false;
            }
          }}
        />
      ) : (
        <>
          <div className="omp-header-title">{sessionName ?? l10n.t("Untitled")}</div>
          <button
            type="button"
            className="omp-icon-button omp-header-rename-button"
            aria-label={l10n.t("Rename conversation")}
            title={l10n.t("Rename conversation")}
            onClick={() => {
              escapedRef.current = false;
              setDraft(sessionName ?? "");
              setEditing(true);
            }}
          >
            <Icon name="edit" />
          </button>
        </>
      )}
    </div>
  );
}
