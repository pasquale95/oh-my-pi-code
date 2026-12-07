// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { SessionListItem } from "../../../protocol/webview-messages";
import { Icon } from "../../components/Icon/Icon";
import { usePopover } from "../../components/hooks/use-popover";
import { searchByFields } from "../../helpers/field-search";
import { formatAge } from "../../helpers/format-age";
import type { HostStore } from "../../state/store";

/**
 * Lists sessions with the current conversation first, narrows them by a search over each
 * title and first user line, and opens or deletes a selected session.
 *
 * @param store the store used to load, switch and delete sessions
 * @param currentSessionFile the active session file, when available
 * @param onClose closes the picker after selection or dismissal
 * @returns the session picker
 */
export function SessionPopover({
  store,
  currentSessionFile,
  onClose,
}: {
  store: HostStore;
  currentSessionFile: string | undefined;
  onClose: () => void;
}): ReactNode {
  const [sessions, setSessions] = useState<readonly SessionListItem[]>();
  const [error, setError] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const { ref, close } = usePopover<HTMLDivElement>(onClose);
  const idPrefix = useId();
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    setError(false);
    store
      .requestSessions()
      .then((result) => {
        if (active) {
          setSessions(result);
        }
      })
      .catch(() => {
        if (active) {
          setError(true);
        }
      });

    return () => {
      active = false;
    };
  }, [store]);

  useEffect(() => {
    ref.current?.querySelector(`[data-selected="true"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  // Search titles and first user lines the way the model picker does; an empty search keeps
  // the list's own order.
  const visible = useMemo(
    () =>
      searchByFields(sessions ?? [], query, (session) => [
        session.title?.trim() || l10n.t("Untitled"),
        session.firstMessage ?? "",
      ]),
    [sessions, query],
  );
  const selectedClamped = Math.min(selected, Math.max(0, visible.length - 1));

  const pick = (session: SessionListItem): void => {
    if (session.path !== currentSessionFile) {
      store.sendIntent({ kind: "switchSession", path: session.path });
    }
    close("composer");
  };

  const openInNewTab = (session: SessionListItem): void => {
    store.sendIntent({ kind: "openSessionInNewTab", path: session.path });
    close("composer");
  };

  // The host confirms, deletes and answers with the new list. After a failure, which the host
  // reports, the list is loaded again so it shows what is really on disk. Focus goes back to
  // the search box, because the row that held it is gone.
  const remove = (session: SessionListItem): void => {
    store
      .deleteSession(session.path)
      .catch(async () => store.requestSessions())
      .then(setSessions, () => setError(true))
      .finally(() => searchRef.current?.focus());
  };

  const activeOptionId = visible.length ? `${idPrefix}-option-${selectedClamped}` : undefined;

  return (
    <div
      ref={ref}
      className="omp-popover omp-popover-body omp-session-popover"
      role="dialog"
      aria-label={l10n.t("Switch session")}
      tabIndex={-1}
      onKeyDown={(event) => {
        // Leave keys to the IME while it composes, so Enter accepts a candidate instead of picking.
        if (event.nativeEvent.isComposing) {
          return;
        }
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setSelected(visible.length ? (selectedClamped + 1) % visible.length : 0);
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          setSelected(visible.length ? (selectedClamped - 1 + visible.length) % visible.length : 0);
        } else if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement)) {
          event.preventDefault();
          const session = visible[selectedClamped];
          if (!session) {
            return;
          }
          // Cmd/Ctrl+Enter is the keyboard form of the new-tab button.
          if (event.metaKey || event.ctrlKey) {
            if (session.path !== currentSessionFile) {
              openInNewTab(session);
            }
          } else {
            pick(session);
          }
        }
      }}
    >
      <input
        ref={searchRef}
        className="omp-popover-search"
        type="text"
        role="combobox"
        aria-label={l10n.t("Search sessions")}
        aria-expanded={visible.length > 0}
        aria-controls={`${idPrefix}-list`}
        aria-autocomplete="list"
        aria-activedescendant={activeOptionId}
        aria-keyshortcuts="Meta+Enter Control+Enter"
        placeholder={l10n.t("Search sessions…")}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setSelected(0);
        }}
      />
      <div
        id={`${idPrefix}-list`}
        className="omp-session-popover-list"
        role="listbox"
        aria-label={l10n.t("Sessions")}
      >
        {error ? (
          <div className="omp-popover-empty">{l10n.t("Couldn’t load sessions.")}</div>
        ) : sessions === undefined ? (
          <div className="omp-popover-empty">{l10n.t("Loading sessions…")}</div>
        ) : sessions.length === 0 ? (
          <div className="omp-popover-empty">{l10n.t("No sessions found.")}</div>
        ) : visible.length === 0 ? (
          <div className="omp-popover-empty" role="status">
            {l10n.t("No sessions match “{0}”", query)}
          </div>
        ) : (
          visible.map((session, index) => (
            <div key={session.path} className="omp-session-row" role="presentation">
              <button
                id={`${idPrefix}-option-${index}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={index === selectedClamped}
                className="omp-popover-row"
                data-selected={index === selectedClamped}
                onMouseMove={() => setSelected(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(session)}
              >
                <span className="omp-popover-label">
                  {session.title?.trim() || l10n.t("Untitled")}
                </span>
                <span className="omp-popover-value">
                  {session.path === currentSessionFile
                    ? l10n.t("Current")
                    : formatAge(session.modifiedAt)}
                </span>
                {session.firstMessage ? (
                  <span className="omp-session-preview">{session.firstMessage}</span>
                ) : null}
              </button>
              {session.path !== currentSessionFile ? (
                // The actions sit under the time, in the space the row reserves on its right.
                <span className="omp-session-actions">
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-hidden="true"
                    className="omp-icon-button"
                    title={l10n.t("Open in new tab")}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => openInNewTab(session)}
                  >
                    <Icon name="link-external" />
                  </button>
                  <button
                    type="button"
                    aria-label={l10n.t(
                      "Delete session {0}",
                      session.title?.trim() || l10n.t("Untitled"),
                    )}
                    className="omp-icon-button"
                    title={l10n.t("Delete session")}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => remove(session)}
                  >
                    <Icon name="trash" />
                  </button>
                </span>
              ) : null}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
