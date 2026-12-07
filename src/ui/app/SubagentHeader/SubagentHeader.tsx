// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { memo, type ReactNode } from "react";
import type { HostSnapshot, SubagentSnapshot } from "../../../protocol/host-state";
import { AgentStatus } from "../../components/AgentStatus/AgentStatus";
import { Icon } from "../../components/Icon/Icon";
import { subagentName } from "../../helpers/subagent-name";
import type { HostStore } from "../../state/store";
import { useHostSelector } from "../../state/use-host-selector";

/**
 * What the subagent header shows, as plain values: which subagent is open and
 * its status. Values survive the copy every message makes on its way from the
 * extension host, so an update about another worker leaves them equal and the
 * header does not render again.
 */
interface HeaderSelection {
  // Registry id of the subagent on screen.
  readonly id: string;
  // Whether a parent subagent sits between this one and the main chat.
  readonly isNested: boolean;
  // Lifecycle state, or unavailable when the registry does not know the subagent.
  readonly status: SubagentSnapshot["status"] | "unavailable";
}

/**
 * Selects only what the subagent header renders, so streamed tokens and other
 * workers' progress do not render it again.
 *
 * @param snapshot the rendered host snapshot
 * @returns the header's inputs, or undefined when no subagent is open
 */
function selectHeader(snapshot: HostSnapshot | undefined): HeaderSelection | undefined {
  const view = snapshot?.subagentView;
  const id = view?.path.at(-1);
  if (!snapshot || !view || id === undefined) {
    return undefined;
  }

  return {
    id,
    isNested: view.path.length > 1,
    status: snapshot.subagents.find((subagent) => subagent.id === id)?.status ?? "unavailable",
  };
}

/**
 * Shows the open subagent's status and fixed name with a back arrow to its
 * parent, then the end controls. Session actions are not available.
 *
 * @param store the host store supplying the open subagent and receiving user intents
 * @param endControls the controls placed after the subagent's name
 * @returns the subagent header, or nothing when its view is closed
 */
export const SubagentHeader = memo(function SubagentHeader({
  store,
  endControls,
}: {
  store: HostStore;
  endControls: ReactNode;
}): ReactNode {
  const selection = useHostSelector(store, selectHeader);
  if (!selection) {
    return null;
  }
  const { id, isNested, status } = selection;
  const backLabel = isNested ? l10n.t("Back to the parent agent") : l10n.t("Back to the main chat");

  // Use the Task row's status display so activity and completion have the same visual meaning.
  // The actions keep the main header's order.
  return (
    <div className="omp-header">
      <button
        type="button"
        className="omp-icon-button"
        aria-label={backLabel}
        title={backLabel}
        onClick={() =>
          store.sendIntent({
            kind: "closeSubagent",
            path: store.viewPath(),
            revision: store.conversationRevision(),
          })
        }
      >
        <Icon name="arrow-left" />
      </button>
      <AgentStatus status={status} />
      <div className="omp-subagent-header-name">{subagentName(id)}</div>
      <div className="omp-header-actions">{endControls}</div>
    </div>
  );
});
