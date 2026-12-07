// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/** Where a container mount came from; a higher-priority source replaces a lower one at the same path. */
type ContainerMountSource = "automatic" | "global" | "project" | "state";

/**
 * One mount of the container. Exactly one of `hostPath` (a bind mount) or `volume` (a named
 * volume) is set.
 */
export interface ContainerMount {
  // The path inside the container.
  readonly containerPath: string;
  // The host path of a bind mount.
  readonly hostPath?: string;
  // The name of a named volume.
  readonly volume?: string;
  // The flags as written by the user, `["ro"]` by default for setting entries, `["rw"]` for automatic binds, empty for the state volume.
  readonly flags: readonly string[];
  readonly source: ContainerMountSource;
}

/** What the host snapshot reports about a container tab. */
export interface ContainerDetails {
  // The container's name, as the runtime lists it.
  readonly name: string;
  readonly runtime: string;
  readonly image: string;
  readonly mounts: readonly ContainerMount[];
  readonly brokerPort?: number;
}
