// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { ContainerDetails, ContainerMount } from "../../../protocol/container";
import { Icon } from "../../components/Icon/Icon";
import { usePopover } from "../../components/hooks/use-popover";
import { StatRow } from "../ContextStatsPopover/ContextStatsPopover";

// Mount groups in display order: what the user works on first, omp's own storage last.
const MOUNT_GROUPS: readonly ContainerMount["source"][] = [
  "automatic",
  "project",
  "global",
  "state",
];

/**
 * Names a group of mounts by where they came from.
 *
 * @param source the mounts' source
 * @returns the localized group title
 */
function groupTitle(source: ContainerMount["source"]): string {
  switch (source) {
    case "automatic":
      return l10n.t("Workspace");
    case "global":
      return l10n.t("Global mounts");
    case "project":
      return l10n.t("Project mounts");
    case "state":
      return l10n.t("omp state");
  }
}

/**
 * Shows one mount as one line: its path in the container, and what the container may do there.
 * A volume says so instead of listing flags, and a bind from another host path names it below.
 *
 * @param mount the mount to show
 * @returns the mount row
 */
function MountRow({ mount }: { mount: ContainerMount }): ReactNode {
  // A bind without `ro` lets the container write to the host, whatever its other flags.
  const isWritable = mount.hostPath !== undefined && !mount.flags.includes("ro");
  const access = mount.volume !== undefined ? l10n.t("volume") : mount.flags.join(",");
  const origin =
    mount.volume ?? (mount.hostPath !== mount.containerPath ? mount.hostPath : undefined);

  return (
    <li className="omp-container-mount" title={mount.containerPath}>
      <Icon name={mount.volume !== undefined ? "database" : "folder"} />
      <span className="omp-container-mount-path">{mount.containerPath}</span>
      <span className="omp-container-mount-access" data-writable={isWritable || undefined}>
        {access}
      </span>
      {origin ? <span className="omp-container-mount-origin">{origin}</span> : null}
    </li>
  );
}

/**
 * Lists what the tab's container runs and can reach, read-only.
 *
 * @param details the name, runtime, image, mounts and host broker of the container
 * @param onClose called on Escape or a click outside
 * @returns the container popover
 */
function ContainerPopover({
  details,
  onClose,
}: {
  details: ContainerDetails;
  onClose: () => void;
}): ReactNode {
  const { ref } = usePopover<HTMLDivElement>(onClose);

  return (
    <div
      ref={ref}
      className="omp-popover omp-popover-body omp-container-popover"
      role="dialog"
      aria-label={l10n.t("Container")}
      tabIndex={-1}
    >
      <div className="omp-control-header">
        <h2 className="omp-control-title">
          <Icon name="package" />
          {l10n.t("Container")}
        </h2>
        <span className="omp-container-name" title={details.name}>
          {details.name}
        </span>
      </div>

      <div className="omp-stat-section">
        <StatRow icon="server-process" label={l10n.t("Runtime")} value={details.runtime} />
        <StatRow icon="archive" label={l10n.t("Image")} value={details.image} />
        <StatRow
          icon="key"
          label={l10n.t("Host broker")}
          value={
            details.brokerPort === undefined ? l10n.t("Off") : `127.0.0.1:${details.brokerPort}`
          }
        />
      </div>

      {MOUNT_GROUPS.map((source) => {
        const mounts = details.mounts.filter((mount) => mount.source === source);
        if (mounts.length === 0) {
          return null;
        }

        return (
          <section key={source} className="omp-stat-section omp-container-group">
            <h3 className="omp-stat-heading">{groupTitle(source)}</h3>
            <ul className="omp-container-mounts">
              {mounts.map((mount) => (
                <MountRow key={mount.containerPath} mount={mount} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/**
 * Keeps the container's dock button and its popover together. The dock shows the control
 * only while the tab runs in a container.
 *
 * @param details the container the tab runs in
 * @param isOpen whether the dock's shared popover state selects the container
 * @param onToggle toggles the container while closing any other dock popover
 * @param onClose dismisses the container on Escape or a click outside
 * @returns the container button and, while open, its popover without a layout wrapper
 */
export function ContainerControl({
  details,
  isOpen,
  onToggle,
  onClose,
}: {
  details: ContainerDetails;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
}): ReactNode {
  const label = l10n.t("Running in a container");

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
        <Icon name="package" />
      </button>
      {isOpen ? <ContainerPopover details={details} onClose={onClose} /> : null}
    </>
  );
}
