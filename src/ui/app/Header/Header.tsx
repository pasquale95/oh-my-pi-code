// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { memo, useEffect, useState, type ReactNode } from "react";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { HostStore } from "../../state/store";
import { useHostSelector } from "../../state/use-host-selector";
import { AgentHeader } from "../AgentHeader/AgentHeader";
import { PaneActions } from "../PaneActions/PaneActions";
import { SettingsButton } from "../SettingsButton/SettingsButton";
import { SubagentHeader } from "../SubagentHeader/SubagentHeader";

/**
 * Identifies the conversation on screen as one string, so the header renders
 * again only when another conversation opens.
 *
 * @param snapshot the rendered host snapshot
 * @returns the open subagent's id or the main session's id, tagged with its kind
 */
function selectConversation(snapshot: HostSnapshot | undefined): string {
  const view = snapshot?.subagentView;

  return view
    ? `subagent:${view.path.at(-1) ?? ""}`
    : `session:${snapshot?.sessionState?.sessionId ?? ""}`;
}

/**
 * Selects the header for the conversation on screen and owns what both
 * headers share: the split, settings and close controls, and the session
 * picker state. The picker closes when the conversation changes.
 *
 * @param store the host store identifying the open conversation and receiving user intents
 * @returns the main agent header or the subagent header
 */
export const Header = memo(function Header({ store }: { store: HostStore }): ReactNode {
  // Observe only which conversation is open; each header owns its own details.
  const conversation = useHostSelector(store, selectConversation);
  const [pickerConversation, setPickerConversation] = useState<string>();

  // The session picker never outlives the conversation it opened on.
  if (pickerConversation !== undefined && pickerConversation !== conversation) {
    setPickerConversation(undefined);
  }
  const close = () => setPickerConversation(undefined);

  // `/resume` in the composer opens the picker for the conversation on screen.
  useEffect(
    () => store.onOpenSessionPicker(() => setPickerConversation(conversation)),
    [store, conversation],
  );

  // The split controls, settings and the close control end both headers' action groups.
  const endControls = (
    <PaneActions store={store} onClose={close}>
      <SettingsButton store={store} onClose={close} />
    </PaneActions>
  );

  return conversation.startsWith("subagent:") ? (
    <SubagentHeader store={store} endControls={endControls} />
  ) : (
    <AgentHeader
      store={store}
      isSessionPickerOpen={pickerConversation !== undefined}
      onToggleSessionPicker={() =>
        setPickerConversation((current) => (current === undefined ? conversation : undefined))
      }
      onClose={close}
      endControls={endControls}
    />
  );
});
