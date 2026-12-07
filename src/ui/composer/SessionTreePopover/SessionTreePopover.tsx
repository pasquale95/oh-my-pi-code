// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import type { SessionTree } from "../../../protocol/webview-messages";
import { Icon } from "../../components/Icon/Icon";
import { usePopover } from "../../components/hooks/use-popover";
import type { HostStore } from "../../state/store";
import { useHostSelector } from "../../state/use-host-selector";
import { branchRows, listRows, searchRows, treeRows, type TreeRow } from "../helpers/tree-rows";

/**
 * Tells whether the conversation can move, which it can only while connected and idle.
 *
 * @param snapshot the rendered host snapshot
 * @returns true when the connection is ready
 */
function selectReady(snapshot: { connectionState: string } | undefined): boolean {
  return snapshot?.connectionState === "ready";
}

/**
 * Draws a row's part of the tree: the line pieces crossing it in each column, the curve that
 * joins a branch's first message to the line it starts from, and the message's dot.
 *
 * @param row the row to draw
 * @returns the decorative graph of the row, hidden from assistive tech
 */
function TreeRails({ row }: { row: TreeRow }): ReactNode {
  return (
    <span className="omp-session-tree-graph" aria-hidden>
      {row.rails.map((rail, column) =>
        rail.up || rail.down ? (
          <span
            key={column}
            className="omp-session-tree-rail"
            data-column={column}
            data-up={rail.up}
            data-down={rail.down}
            data-elbow={row.elbow && column === row.column - 1}
          />
        ) : null,
      )}
      {row.elbow ? <span className="omp-session-tree-elbow" data-column={row.column - 1} /> : null}
      <span className="omp-session-tree-dot" data-column={row.column} />
    </span>
  );
}

/**
 * Lists the user messages of the session so one can be rewound to (`branch`) or moved to
 * (`tree`), narrows them by a search, and sends the chosen move to the host.
 *
 * @param store the store used to load the tree and send the move
 * @param mode `branch` lists the active path newest first, `tree` the whole tree with folded branches
 * @param sessionId the session the move belongs to
 * @param onClose closes the picker after a pick or dismissal
 * @returns the picker
 */
export function SessionTreePopover({
  store,
  mode,
  sessionId,
  onClose,
}: {
  store: HostStore;
  mode: "branch" | "tree";
  sessionId: string;
  onClose: () => void;
}): ReactNode {
  const [tree, setTree] = useState<SessionTree>();
  const [error, setError] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const { ref, close } = usePopover<HTMLDivElement>(onClose);
  const idPrefix = useId();
  const ready = useHostSelector(store, selectReady);

  useEffect(() => {
    let active = true;
    setError(false);
    store
      .requestSessionTree()
      .then((result) => {
        if (active) {
          setTree(result);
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

  // A search lists every matching message flat, so a deep branch is reachable without
  // unfolding; each row keeps its own action.
  const searching = query.trim() !== "";
  const rows = useMemo((): readonly TreeRow[] => {
    if (!tree) {
      return [];
    }
    if (mode === "branch") {
      return listRows(searchRows(branchRows(tree), query), !searching);
    }
    if (searching) {
      return listRows(searchRows(tree.nodes, query), false);
    }

    return treeRows(tree, expanded);
  }, [tree, mode, query, searching, expanded]);
  const selectedClamped = Math.min(selected, Math.max(0, rows.length - 1));
  const hereId = tree?.nodes.findLast((node) => node.onActivePath)?.id;

  // An active row moves to just before its message; a branch row moves to the branch's end,
  // unless that end is a question's answer, which omp reopens only in its terminal.
  const pick = (row: TreeRow): void => {
    const entryId = row.kind === "branch" ? row.node.tip : row.node.id;
    if (!ready || entryId === undefined) {
      return;
    }
    store.sendIntent({ kind: "navigateTree", sessionId, entryId });
    close("composer");
  };

  // Unfolds or folds a branch row; other rows and searches have nothing to fold.
  const setFolded = (row: TreeRow | undefined, folded: boolean): void => {
    if (!row?.foldable || searching) {
      return;
    }
    setExpanded((current) => {
      const next = new Set(current);
      if (folded) {
        next.delete(row.node.id);
      } else {
        next.add(row.node.id);
      }

      return next;
    });
  };

  const activeOptionId = rows.length ? `${idPrefix}-option-${selectedClamped}` : undefined;
  const label = mode === "branch" ? l10n.t("Branch from a message") : l10n.t("Session tree");

  return (
    <div
      ref={ref}
      className="omp-popover omp-popover-body omp-session-tree-popover"
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={(event) => {
        // Leave keys to the IME while it composes, so Enter accepts a candidate instead of picking.
        if (event.nativeEvent.isComposing) {
          return;
        }
        const row = rows[selectedClamped];
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setSelected(rows.length ? (selectedClamped + 1) % rows.length : 0);
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          setSelected(rows.length ? (selectedClamped - 1 + rows.length) % rows.length : 0);
        } else if (event.key === "Enter") {
          event.preventDefault();
          if (row) {
            pick(row);
          }
        } else if (mode === "tree" && !searching && event.key === "ArrowRight") {
          event.preventDefault();
          setFolded(row, false);
        } else if (mode === "tree" && !searching && event.key === "ArrowLeft") {
          event.preventDefault();
          setFolded(row, true);
        }
      }}
    >
      <div className="omp-control-header">
        <h2 className="omp-control-title">
          <Icon name={mode === "branch" ? "git-branch" : "list-tree"} />
          {label}
        </h2>
      </div>
      <input
        className="omp-popover-search"
        type="text"
        role="combobox"
        aria-label={l10n.t("Search messages")}
        aria-expanded={rows.length > 0}
        aria-controls={`${idPrefix}-list`}
        aria-autocomplete="list"
        aria-activedescendant={activeOptionId}
        placeholder={l10n.t("Search messages…")}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setSelected(0);
        }}
      />
      <div
        id={`${idPrefix}-list`}
        className="omp-session-tree-list"
        role="listbox"
        aria-label={label}
      >
        {error ? (
          <div className="omp-popover-empty">{l10n.t("Couldn’t load the session tree.")}</div>
        ) : tree === undefined ? (
          <div className="omp-popover-empty" role="status">
            {l10n.t("Loading the session tree…")}
          </div>
        ) : tree.nodes.length === 0 ? (
          <div className="omp-popover-empty">{l10n.t("No messages yet.")}</div>
        ) : rows.length === 0 ? (
          <div className="omp-popover-empty" role="status">
            {l10n.t("No messages match “{0}”", query)}
          </div>
        ) : (
          rows.map((row, index) => {
            const endsOnAnswer = row.kind === "branch" && row.node.tip === undefined;

            return (
              <button
                key={row.node.id}
                id={`${idPrefix}-option-${index}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={index === selectedClamped}
                aria-disabled={!ready || endsOnAnswer}
                aria-expanded={row.foldable && !searching ? expanded.has(row.node.id) : undefined}
                className="omp-popover-row omp-session-tree-row"
                title={
                  endsOnAnswer
                    ? l10n.t(
                        "This branch ends on an answered question, which only omp in a terminal can reopen",
                      )
                    : row.node.onActivePath
                      ? l10n.t("On the current branch")
                      : l10n.t("On another branch")
                }
                data-selected={index === selectedClamped}
                data-kind={row.kind}
                data-column={row.column}
                data-active-path={row.node.onActivePath}
                data-here={row.node.id === hereId}
                onMouseMove={() => setSelected(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(row)}
              >
                <TreeRails row={row} />
                <span className="omp-popover-label omp-session-tree-text">{row.node.text}</span>
                {row.node.label ? (
                  <span className="omp-session-tree-chip">{row.node.label}</span>
                ) : null}
                {row.size !== undefined && !expanded.has(row.node.id) ? (
                  <span className="omp-popover-value">
                    {row.size === 1 ? l10n.t("1 message") : l10n.t("{0} messages", row.size)}
                  </span>
                ) : null}
                {row.node.id === hereId ? (
                  <span className="omp-popover-value">{l10n.t("you are here")}</span>
                ) : null}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
