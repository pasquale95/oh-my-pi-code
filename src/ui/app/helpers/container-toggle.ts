// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { HostSnapshot } from "../../../protocol/host-state";

/**
 * What the toggle needs from the snapshot, as plain values, so streamed tokens do not render it.
 */
export interface ContainerToggleState {
  // Whether the toggle is shown: the host supports containers and the session is clean.
  readonly isVisible: boolean;
  // Whether the tab runs omp in a container.
  readonly isEnabled: boolean;
}

/**
 * Derives the toggle's state: it shows only while this host supports containers and the
 * session is clean, meaning it has no transcript entry and no turn in flight.
 *
 * @param snapshot the rendered host snapshot
 * @returns whether to show the toggle and the tab's current mode
 */
export function selectContainerToggle(snapshot: HostSnapshot | undefined): ContainerToggleState {
  const container = snapshot?.container;
  const isClean = snapshot !== undefined && snapshot.entries.length === 0 && !snapshot.isStreaming;

  return {
    isVisible: container?.isAvailable === true && isClean,
    isEnabled: !!container?.isEnabled,
  };
}
