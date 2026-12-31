// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useCallback, useId, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { WebviewDisplaySettings } from "../../../protocol/webview-messages";
import { Icon } from "../../components/Icon/Icon";
import { usePopover } from "../../components/hooks/use-popover";
import { subagentName } from "../../helpers/subagent-name";
import type { HostStore } from "../../state/store";
import { useHostSelector } from "../../state/use-host-selector";
import { TaskWorkerRow } from "../../transcript/TaskWorkerRow/TaskWorkerRow";
import { compareSubagents } from "../helpers/compare-subagents";
import { directSubagents, isLive } from "../helpers/direct-subagents";

/**
 * Lists the workers with the Task card's rows: the live ones, or every one the
 * conversation has spawned. Clicking a row opens that subagent's transcript.
 *
 * @param store the store supplying the workers, their model names and receiving the open request
 * @param scope the subagent whose direct children are listed, or undefined for the main chat's workers
 * @param sortOrder the display order for both filters
 * @param count how many workers are live, shown beside the title
 * @param onClose called on Escape, a click outside, or after a row opens its subagent
 * @returns the workers popover
 */
function SubagentsPopover({
  store,
  scope,
  sortOrder,
  count,
  onClose,
}: {
  store: HostStore;
  scope: string | undefined;
  sortOrder: WebviewDisplaySettings["subagentSortOrder"];
  count: number;
  onClose: () => void;
}): ReactNode {
  // Nothing live to show opens straight on the full history; each pane's radios form their own group.
  const [showAll, setShowAll] = useState(count === 0);
  const group = useId();

  // Only the open popover follows every worker update; the button follows the count.
  const select = useCallback((snapshot: HostSnapshot | undefined) => snapshot?.subagents, []);
  const registry = useHostSelector(store, select);

  // Filtering makes a private copy, so sorting never changes the inline Task cards.
  const workers = useMemo(() => {
    const children = directSubagents(registry ?? [], scope);
    const visible = showAll ? children : children.filter(isLive);
    if (
      sortOrder === "newestFirst" ||
      sortOrder === "oldestFirst" ||
      sortOrder === "alphabetical"
    ) {
      visible.sort((left, right) => compareSubagents(left, right, sortOrder));
    }

    return visible;
  }, [registry, scope, showAll, sortOrder]);
  const { ref } = usePopover<HTMLDivElement>(onClose);

  // Each row names the subagent it opens; one listener serves every row.
  const onClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const id = (event.target as Element).closest<HTMLElement>("[data-subagent-id]")?.dataset
        .subagentId;
      if (id) {
        store.sendIntent({
          kind: "openSubagent",
          id,
          path: store.viewPath(),
          revision: store.conversationRevision(),
        });
        onClose();
      }
    },
    [store, onClose],
  );

  return (
    <div
      ref={ref}
      className="omp-popover omp-popover-body omp-subagents-popover"
      role="dialog"
      aria-label={l10n.t("Subagents")}
      tabIndex={-1}
      onClick={onClick}
    >
      <div className="omp-control-header">
        <h2 className="omp-control-title">
          <Icon name="organization" />
          {l10n.t("Subagents")}
        </h2>
        <div className="omp-segmented" role="radiogroup" aria-label={l10n.t("Subagents shown")}>
          {(["Active", "All"] as const).map((option) => (
            <label className="omp-segment" key={option}>
              <input
                type="radio"
                name={group}
                checked={showAll === (option === "All")}
                onChange={() => setShowAll(option === "All")}
              />
              <span>{option === "Active" ? l10n.t("Active ({0})", count) : l10n.t("All")}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="omp-subagents">
        {workers.map((worker) => (
          <TaskWorkerRow
            key={worker.id}
            name={subagentName(worker.id)}
            state={worker.status}
            worker={worker}
            catalog={store}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * Keeps the subagents' dock button and its popover together. The dock shows
 * the control once the conversation has spawned a worker; the button counts
 * only the workers running or waiting to start.
 *
 * @param store the store supplying the workers to the popover
 * @param scope the subagent whose direct children are listed, or undefined for the main chat's workers
 * @param sortOrder the display order for both filters
 * @param count how many workers are live
 * @param isOpen whether the dock's shared popover state selects the workers
 * @param onToggle toggles the workers while closing any other dock popover
 * @param onClose dismisses the workers on Escape, a click outside, or opening one
 * @returns the workers button and, while open, its popover without a layout wrapper
 */
export function SubagentsControl({
  store,
  scope,
  sortOrder,
  count,
  isOpen,
  onToggle,
  onClose,
}: {
  store: HostStore;
  scope?: string;
  sortOrder: WebviewDisplaySettings["subagentSortOrder"];
  count: number;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
}): ReactNode {
  // With nothing live, the button is the bare icon.
  const label =
    count === 0
      ? l10n.t("Subagents")
      : count === 1
        ? l10n.t("1 active subagent")
        : l10n.t("{0} active subagents", count);

  // The count is visible; the label says the same in words.
  return (
    <>
      <button
        type="button"
        className="omp-dock-chip"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={onToggle}
      >
        <Icon name="organization" />
        {count > 0 ? <span aria-hidden>{count}</span> : null}
      </button>
      {isOpen ? (
        <SubagentsPopover
          store={store}
          scope={scope}
          count={count}
          sortOrder={sortOrder}
          onClose={onClose}
        />
      ) : null}
    </>
  );
}
