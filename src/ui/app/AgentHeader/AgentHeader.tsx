// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { memo, type ReactNode } from "react";
import type { HostStore } from "../../state/store";
import { useHostSnapshot } from "../../state/use-host-snapshot";
import { ConversationTitle } from "../ConversationTitle/ConversationTitle";
import { HeaderActions } from "../HeaderActions/HeaderActions";

const HEADER_FIELDS = ["sessionState"] as const;

/**
 * Arranges the main agent's editable title, then its actions: the session
 * actions, then the end controls. The parent header owns whether the session
 * picker is open.
 *
 * @param store the host store supplying session details and receiving user intents
 * @param isSessionPickerOpen whether the parent header's shared state selects the session picker
 * @param onToggleSessionPicker toggles the session picker
 * @param onClose closes the session picker before commands or after its dismissal
 * @param endControls the controls placed after the session actions
 * @returns the main header, or nothing before the first snapshot
 */
export const AgentHeader = memo(function AgentHeader({
  store,
  isSessionPickerOpen,
  onToggleSessionPicker,
  onClose,
  endControls,
}: {
  store: HostStore;
  isSessionPickerOpen: boolean;
  onToggleSessionPicker: () => void;
  onClose: () => void;
  endControls: ReactNode;
}): ReactNode {
  // Observe the session details the title and picker use.
  const snapshot = useHostSnapshot(store, HEADER_FIELDS);
  if (!snapshot) {
    return null;
  }
  const sessionState = snapshot.sessionState;

  return (
    <div className="omp-header">
      <ConversationTitle sessionName={sessionState?.sessionName} store={store} />
      <HeaderActions
        store={store}
        currentSessionFile={sessionState?.sessionFile}
        isSessionPickerOpen={isSessionPickerOpen}
        onToggleSessionPicker={onToggleSessionPicker}
        onClose={onClose}
        endControls={endControls}
      />
    </div>
  );
});
