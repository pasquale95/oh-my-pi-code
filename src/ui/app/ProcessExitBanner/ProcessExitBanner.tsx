// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { memo, type ReactNode } from "react";
import { Icon, OmpMark } from "../../components/Icon/Icon";
import type { HostStore } from "../../state/store";
import { useHostSnapshot } from "../../state/use-host-snapshot";

const BANNER_FIELDS = ["connectionState", "processExit", "connectionError"] as const;

/**
 * Names why the connection ended, preferring an explicit connection problem.
 *
 * @param connectionError the reason a live connection could not be used
 * @param processExit the retained exit evidence, when the CLI exited
 * @returns the sentence shown above the restart action
 */
function disconnectReason(
  connectionError: string | undefined,
  processExit: { readonly reason?: "protocol_error" } | undefined,
): string {
  if (connectionError) {
    return connectionError;
  }
  if (processExit?.reason === "protocol_error") {
    return l10n.t("omp connection stopped because of a protocol error");
  }

  return processExit ? l10n.t("omp stopped unexpectedly") : l10n.t("omp is disconnected");
}

/**
 * Shows connection progress, failures, and manual recovery above the composer,
 * or as a centred setup screen when omp has never connected.
 *
 * @param store the authoritative host store supplying connection evidence and receiving manual CLI restart intents
 * @param setup whether to render a dead connection as the full setup screen instead of a banner
 * @returns the connection banner or setup screen, or null when neither is needed
 */
export const ProcessExitBanner = memo(function ProcessExitBanner({
  store,
  setup = false,
}: {
  store: HostStore;
  setup?: boolean;
}): ReactNode {
  // Subscribe only to evidence that changes connection progress or recovery controls.
  const snapshot = useHostSnapshot(store, BANNER_FIELDS);
  if (!snapshot) {
    return null;
  }
  const { connectionState, processExit, connectionError } = snapshot;
  // Show progress while retaining any conversation during a restart.
  if (
    connectionState === "locating" ||
    connectionState === "starting" ||
    connectionState === "handshaking"
  ) {
    // Before the first connection, wait in place of the chat instead of offering a composer.
    if (setup) {
      return (
        <section className="omp-connection-setup" role="status">
          <Icon name="loading" spin />
          <div>{l10n.t("Connecting to omp…")}</div>
        </section>
      );
    }

    return (
      <section className="omp-banner" role="status">
        {connectionState === "starting"
          ? l10n.t("Reconnecting to omp…")
          : l10n.t("Connecting to omp…")}
      </section>
    );
  }

  // Show recovery controls only for a disconnected connection.
  if (connectionState !== "dead") {
    return null;
  }

  // Without a conversation to keep, explain the problem in place of the chat.
  const reason = disconnectReason(connectionError, processExit);
  if (setup) {
    return (
      <section className="omp-connection-setup" role="alert">
        <span className="omp-connection-setup-mark">
          <OmpMark size={40} />
        </span>
        <div className="omp-connection-setup-lede">{l10n.t("omp is not connected")}</div>
        <div>{reason}</div>
        <div className="omp-connection-setup-actions">
          <button
            type="button"
            className="omp-primary-button"
            onClick={() => store.sendIntent({ kind: "runHostCommand", command: "restartCli" })}
          >
            {l10n.t("Connect")}
          </button>
          <button
            type="button"
            className="omp-secondary-button"
            onClick={() => store.sendIntent({ kind: "runHostCommand", command: "openSettings" })}
          >
            {l10n.t("Open Settings")}
          </button>
        </div>
        {/* VS Code opens web links itself, asking the user to confirm. */}
        <a href="https://omp.sh/docs/quickstart">{l10n.t("New to omp? Read the install guide")}</a>
      </section>
    );
  }

  // Keep diagnostics optional and restart separate from message submission.
  return (
    <section className="omp-banner omp-process-exit" role="alert">
      <div className="omp-banner-actions">
        <span>
          {reason}
          {processExit?.code != null ? ` ${l10n.t("(exit code {0})", processExit.code)}` : ""}
        </span>
        <button
          type="button"
          className="omp-secondary-button"
          onClick={() => store.sendIntent({ kind: "runHostCommand", command: "restartCli" })}
        >
          {l10n.t("Restart omp")}
        </button>
      </div>
      {processExit?.stderrTail ? (
        <details>
          <summary>{l10n.t("Show stderr")}</summary>
          <pre tabIndex={0} aria-label={l10n.t("omp stderr")}>
            {processExit.stderrTail}
          </pre>
        </details>
      ) : null}
    </section>
  );
});
