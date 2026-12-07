// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { constants } from "node:fs";
import { access, mkdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  RECOMMENDED_CLI_VERSION,
  type AuthBrokerPort,
  type CliLocatorPort,
  type CliSpec,
  type ContainerLaunch,
  type ContainerLauncherPort,
} from "../ports/cli";
import type { EditorHostPort } from "../ports/editor";
import type { HostToolHandlerPort, HostUriHandlerPort } from "../ports/host-bridge";
import type { LoggerPort } from "../ports/platform";
import type { SessionSelectionPort } from "../ports/session-selection";
import type { AgentExit } from "../ports/transport";
import type { ConversationBridgePort, NotifierPort } from "../ports/ui";
import type { WorkspacePort } from "../ports/workspace";
import { EXTENSION_DISPLAY_NAME } from "../protocol/branding";
import type { ContainerDetails, ContainerMount } from "../protocol/container";
import {
  AuthBrokerError,
  CliLaunchError,
  CliNotFoundError,
  ContainerFolderNotLocalError,
  ContainerFolderNotMountedError,
  ContainerFolderRequiredError,
  ContainerImageMissingError,
  ContainerLaunchError,
  ContainerRemoveError,
  errorMessage,
  NoModelsConfiguredError,
  RpcCommandError,
  SESSION_MODEL_UNAVAILABLE_RE,
} from "../protocol/errors";
import type { HostDelta, HostSnapshot } from "../protocol/host-state";
import type { ConversationIntent } from "../protocol/webview-messages";
import { isOlderVersion } from "../rpc/cli-candidates";
import { OmpClient } from "../rpc/client";
import {
  containerSessionDir,
  containerSessionLabel,
  isVisibleInContainer,
  resolveMounts,
  runtimeLabel,
} from "../rpc/container-mounts";
import { buildRpcArgs, getNoColorEnvVars } from "../rpc/rpc-args";
import { StdioAgentTransportAdapter } from "../rpc/stdio-transport";
import { ApprovalRouter } from "../session/approval-router";
import { SessionController } from "../session/session-controller";
import { readSessionHeader, SessionRegistry } from "../session/session-registry";
import { SettingsRegistry } from "../session/settings-registry-runtime";
import { TranscriptStore } from "../session/transcript-store";

// Request deltas the view receives while omp is still starting; each one carries its complete list.
const STARTUP_DIALOG_DELTAS: Partial<Record<HostDelta["kind"], true>> = {
  pendingAsk: true,
  pendingApprovals: true,
  pendingGenericRequests: true,
};

// How long a replacement waits for the runtime to confirm the previous container is gone.
const CONTAINER_REMOVE_TIMEOUT_MS = 10_000;

// How often a reopened tab asks the runtime whether its last container is gone.
const CONTAINER_POLL_MS = 500;

/** The mode and version of the omp a start runs, kept apart from any error the start raises. */
interface StartedCli {
  // Whether omp runs in a container, where updating means a newer image.
  readonly container: boolean;
  // The version the located CLI or the image reported.
  readonly version: string;
}

/**
 * Tells the user how to get a newer omp in the mode it runs in.
 *
 * @param container whether omp runs in a container
 * @returns the localized advice
 */
function updateAdvice(container: boolean): string {
  return container
    ? l10n.t("Rebuild the image with a newer omp, or set omp.container.image to a newer one.")
    : l10n.t("Update omp with `omp update --stable`.");
}

/** A container whose session was disposed, which must be gone before the tab launches again. */
interface PreviousContainer {
  // The container's name, as the runtime lists it.
  readonly name: string;
  // The launch that created it, which can remove it again.
  readonly launch: ContainerLaunch;
  // The removal in progress; unset after a failed one, so the next launch tries again.
  removal: Promise<void> | undefined;
}

/**
 * Reports whether a controller delta can change the notification state.
 *
 * @param delta the published controller delta
 * @returns true when the notification policy needs a fresh snapshot
 */
function changesAttention(delta: HostDelta): boolean {
  switch (delta.kind) {
    case "connectionState":
    case "sessionState":
    case "pendingAsk":
    case "pendingApprovals":
    case "pendingGenericRequests":
      return true;
    default:
      return false;
  }
}

/**
 * Resolves a folder that exists on the host and can be entered.
 *
 * @param folder an absolute folder path
 * @returns its real path, or undefined when it is relative, missing, not a folder or not enterable
 */
async function enterableRealPath(folder: string): Promise<string | undefined> {
  if (!isAbsolute(folder)) {
    return undefined;
  }
  try {
    const metadata = await stat(folder);
    await access(folder, constants.X_OK);

    return metadata.isDirectory() ? await realpath(folder) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Tells whether a host folder is visible at the same path in the container. The container sees
 * only the paths as written, so the folder as written must lie under a bind of the same path.
 * Its real path must also lie under such a bind once the mounts are resolved, so a symlink inside
 * a mount cannot lead outside it; a bind whose path cannot be resolved shows nothing.
 *
 * @param folder the folder as written, the path omp and the container use
 * @param realFolder the real path of the folder
 * @param mounts the resolved container mounts
 * @returns true when both paths lie under a bind of the same host path
 */
async function isFolderMounted(
  folder: string,
  realFolder: string,
  mounts: readonly ContainerMount[],
): Promise<boolean> {
  // A folder that is not mounted as written would be created empty in the container.
  if (!isVisibleInContainer(folder, mounts)) {
    return false;
  }

  // Resolve every mount; a volume keeps its path when that path does not exist on the host.
  const resolved = await Promise.all(
    mounts.map(async (mount): Promise<ContainerMount | undefined> => {
      const containerPath = await realpath(mount.containerPath).catch(() => undefined);
      if (mount.hostPath === undefined) {
        return { ...mount, containerPath: containerPath ?? mount.containerPath };
      }
      const hostPath = await realpath(mount.hostPath).catch(() => undefined);

      return containerPath && hostPath ? { ...mount, containerPath, hostPath } : undefined;
    }),
  );

  return isVisibleInContainer(
    realFolder,
    resolved.filter((mount) => mount !== undefined),
  );
}

/** A started CLI process awaiting its controller handshake. */
interface LaunchedCli {
  // The RPC client bound to the started transport.
  readonly client: OmpClient;
  // Reads the exit info captured while the handshake was pending.
  readonly earlyExit: () => AgentExit | undefined;
  // Releases the early-exit observer once the handshake settles.
  readonly earlyExitSubscription: { dispose(): void };
}

/** Dependencies supplied by the composition root for one workspace runtime. */
interface SessionRuntimeOptions {
  // Finds a runnable omp CLI installation.
  readonly locator: CliLocatorPort;
  // Provides the current extension settings.
  readonly settings: SettingsRegistry;
  // Exposes the working folder and every folder open in the window.
  readonly workspace: WorkspacePort;
  // Exposes active-editor state and editor actions.
  readonly editor: EditorHostPort;
  // Handles agent-initiated editor tool calls.
  readonly hostTools: HostToolHandlerPort;
  // Serves agent requests for editor-backed URIs.
  readonly hostUris: HostUriHandlerPort;
  // Shows user-facing runtime messages.
  readonly notifier: NotifierPort;
  // Records runtime diagnostics.
  readonly logger: LoggerPort;
  // Posts snapshots, deltas, and outbound messages to the chat view.
  readonly chatView: ConversationBridgePort;
  // Persists the selected saved session path.
  readonly selection: SessionSelectionPort;
  // The tab's conversation, stable across window reloads; its containers carry it as a label.
  readonly conversationId: string;
  // Checks the image and creates the container of a container-mode launch.
  readonly containerLauncher: ContainerLauncherPort;
  // Serves the host login to containers when host credentials are on.
  readonly authBroker: AuthBrokerPort;
  // The host platform, the current one by default; Windows hosts have no container mode.
  readonly platform?: NodeJS.Platform;
  // The host home folder, the current user's by default; it holds the container sessions.
  readonly home?: string;
  // How long a replacement waits for the previous container's removal; ten seconds by default.
  readonly containerRemoveTimeoutMs?: number;
  // The older omp versions already warned about in this window, one key per mode and version; the
  // activation owns it so every tab shares it.
  readonly warnedCliVersions: Set<string>;
  // Whether omp can reach the user's microphone; false in a remote window such as SSH, a dev container or WSL.
  readonly isDictationAvailable: boolean;
  /**
   * Observes full snapshots when connection or request state needs attention.
   *
   * @param state the current host state
   */
  readonly onAttentionChange?: (state: HostSnapshot) => void;
}

/**
 * Owns the CLI process and its session controller while leaving IDE surfaces
 * and persistence to the composition root.
 */
export class SessionRuntime {
  #controller: SessionController | undefined;
  #transport: StdioAgentTransportAdapter | undefined;
  #client: OmpClient | undefined;
  #deltaSubscription: { dispose(): void } | undefined;
  #outboundSubscription: { dispose(): void } | undefined;
  // Retain the published conversation until a replacement connection is ready.
  // This snapshot also lets a reloaded webview show the disconnected state.
  #recoverySnapshot: HostSnapshot | undefined;
  // Remains true after a successful connection so retries retain established history.
  #hasConnected = false;
  #startInFlight: Promise<void> | undefined;
  #restartInFlight: Promise<void> | undefined;
  // The end of the promise chain; each session change waits for the previous one.
  #sessionChanges: Promise<void> = Promise.resolve();
  #disposed = false;
  readonly #platform: NodeJS.Platform;
  readonly #home: string;
  // The tab's container mode, pinned by its first launch, the toggle or a resumed session.
  #containerOverride: boolean | undefined;
  // Set after a failed mode switch: the saved session ran in the other mode and is not resumed,
  // even when clearing it could not be saved. A ready session clears this.
  #ignoresSavedSession = false;
  // Whether the latest launch chose container mode.
  #isContainerMode: boolean | undefined;
  // The mode and version of the omp the latest start runs, once the CLI or image is found.
  #startedCli: StartedCli | undefined;
  // The container the tab runs in, from its launch until the session is disposed.
  #containerDetails: ContainerDetails | undefined;
  // Cancels the container launch in progress when the session is disposed.
  #containerAbort: AbortController | undefined;
  // The created container, removed when the session is disposed.
  #containerLaunch: ContainerLaunch | undefined;
  // The started container of a disposed session, until the runtime confirms it is gone.
  #previousContainer: PreviousContainer | undefined;
  // Whether this runtime saw that no container of an earlier window is left for this tab.
  #hasCheckedConversationContainers = false;
  // Whether this start or restart already showed the skipped mount paths.
  #hasShownMountWarnings = false;
  // The last session file the guard ignored, so each path is logged once.
  #ignoredSessionFile: string | undefined;

  /**
   * Stores the dependencies shared by each connection.
   *
   * @param options the workspace services and adapters
   */
  constructor(private readonly options: SessionRuntimeOptions) {
    this.#platform = options.platform ?? process.platform;
    this.#home = options.home ?? homedir();

    // Keep manual startup available in the chat when automatic startup is disabled.
    this.#publishConnection("dead", l10n.t("omp is not running. Use Connect to start it."));
  }

  /**
   * Returns the current controller.
   *
   * @returns the controller, or undefined when no connection exists
   */
  get controller(): SessionController | undefined {
    return this.#controller;
  }

  /**
   * Starts the saved session, retrying once without an unavailable selection.
   *
   * @returns resolves when startup has been handled
   */
  async start(): Promise<void> {
    if (this.#disposed) {
      return;
    }
    if (this.#restartInFlight) {
      await this.#restartInFlight;

      return;
    }
    if (this.#controller) {
      return;
    }
    if (this.#startInFlight) {
      await this.#startInFlight;

      return;
    }

    // Show connection progress before locating the CLI.
    this.#publishConnection("locating");

    // Keep startup available to callers until connection and recovery finish.
    const starting = this.#start();
    this.#startInFlight = starting;
    // User session changes wait until startup and model recovery have settled.
    this.#sessionChanges = starting.catch(() => {});
    try {
      await starting;
    } finally {
      if (this.#startInFlight === starting) {
        this.#startInFlight = undefined;
      }
    }
  }

  /**
   * Rebuilds the CLI connection using the currently selected session.
   *
   * @param clean whether the replacement opens a clean session instead of resuming the current one
   * @returns resolves when restart has been handled
   */
  async restart(clean = false): Promise<void> {
    if (this.#disposed) {
      return;
    }
    // Coalesce repeated restart requests so they cannot spawn competing CLIs.
    if (this.#restartInFlight) {
      await this.#restartInFlight;

      return;
    }

    const restarting = this.#restart(clean);
    this.#restartInFlight = restarting;

    // Retire queued work from the old controller and order new work after recovery.
    this.#sessionChanges = restarting.catch(() => {});
    try {
      await restarting;
    } finally {
      if (this.#restartInFlight === restarting) {
        this.#restartInFlight = undefined;
      }
    }
  }

  /**
   * Rebuilds the connection after any existing restart so accepted settings are read again.
   *
   * @returns resolves when the replacement has been handled
   */
  async restartAfterCurrent(): Promise<void> {
    // An older replacement may already have read launch inputs before acceptance.
    if (this.#restartInFlight) {
      await this.#restartInFlight;
    }

    // Reuse restart serialization and its disposal guard for the fresh launch.
    await this.restart();
  }

  /**
   * Switches to a saved session, recovering an unavailable model.
   *
   * @param path the saved session to open
   * @param controller the current controller, when already captured
   * @returns resolves when the switch has been handled
   */
  async switchSession(path: string, controller = this.#controller): Promise<void> {
    return this.#enqueueSessionChange(controller, async (current) => {
      // Check the current session only after earlier changes have settled.
      if (path === current.snapshot().sessionState?.sessionFile) {
        return;
      }

      // Switch the CLI and recover only if the connection is still current.
      try {
        if (await current.switchSession(path)) {
          await this.#followSessionFolder(current);
        }
      } catch (error) {
        if (this.#disposed || controller !== this.#controller) {
          return;
        }
        this.options.logger.warn(`Could not switch omp sessions: ${errorMessage(error)}`);
        await this.#recoverSessionModel(path, current, error);
      }
    });
  }

  /**
   * Rewinds the conversation to an earlier message after any earlier session
   * change has settled.
   *
   * @param sessionId the session the selected message belongs to
   * @param displayId display id of the selected user message
   * @returns resolves when the rewind has been handled
   */
  async rewindToMessage(sessionId: string, displayId: string): Promise<void> {
    // Capture the current connection before placing the change in the queue.
    const controller = this.#controller;

    return this.#enqueueSessionChange(controller, async (current) => {
      await current.rewindToMessage(sessionId, displayId);
    });
  }

  /**
   * Moves to an entry of the current session after any earlier session
   * change has settled.
   *
   * @param sessionId the session the entry belongs to
   * @param entryId CLI entry id taken from a session tree request
   * @returns resolves when the move has been handled
   */
  async navigateTree(sessionId: string, entryId: string): Promise<void> {
    // Capture the current connection before placing the change in the queue.
    const controller = this.#controller;

    return this.#enqueueSessionChange(controller, async (current) => {
      await current.navigateTree(sessionId, entryId);
    });
  }

  /**
   * Copies the session into a new one and switches to the copy after any
   * earlier session change has settled.
   *
   * @returns resolves when the fork has been handled
   */
  async forkSession(): Promise<void> {
    // Capture the current connection before placing the change in the queue.
    const controller = this.#controller;

    return this.#enqueueSessionChange(controller, async (current) => {
      if (await current.forkSession()) {
        await this.#followSessionFolder(current);
      }
    });
  }

  /**
   * Starts a new session after any earlier session change has settled.
   *
   * @returns resolves when the session change has been handled
   */
  async newSession(): Promise<void> {
    // Capture the current connection before placing the change in the queue.
    const controller = this.#controller;

    return this.#enqueueSessionChange(controller, async (current) => {
      await current.newSession();
    });
  }

  /**
   * Clears the conversation after any earlier session change has settled.
   *
   * @returns resolves when the clear has been handled
   */
  async clearContext(): Promise<void> {
    // Capture the current connection before placing the change in the queue.
    const controller = this.#controller;

    return this.#enqueueSessionChange(controller, async (current) => {
      await current.clearContext();
    });
  }

  /**
   * Orders a session change and ignores work for a retired controller.
   *
   * @param controller the connection captured when the action was requested
   * @param change the complete change, including any recovery
   * @returns the result of the requested change
   */
  async #enqueueSessionChange(
    controller: SessionController | undefined,
    change: (controller: SessionController) => Promise<void>,
  ): Promise<void> {
    // Chain the change after earlier work, skipping a connection that was replaced.
    const operation = this.#sessionChanges.then(async () => {
      if (this.#disposed || !controller || controller !== this.#controller) {
        return;
      }
      await change(controller);
    });

    // Keep the chain usable after a failure while returning the original error to the caller.
    this.#sessionChanges = operation.catch(() => {});

    return operation;
  }

  /**
   * Posts the complete current state again. A startup snapshot can arrive before the
   * webview script is listening; deltas alone cannot rebuild a newly opened or reloaded conversation.
   */
  resendSnapshot(): void {
    // While omp starts, the startup state also carries the dialogs omp waits on to finish starting.
    const recovery = this.#recoverySnapshot;
    const live = this.#controller?.snapshot();
    const state =
      recovery && live
        ? {
            ...recovery,
            pendingAsk: live.pendingAsk,
            pendingApprovals: live.pendingApprovals,
            pendingGenericRequests: live.pendingGenericRequests,
          }
        : (recovery ?? live);
    if (state && !this.#disposed) {
      this.#postSnapshot(state);
    }
  }

  /**
   * Routes session-owned webview intents.
   *
   * @param intent the intent received from the webview
   * @returns resolves after the intent has been handled
   */
  async handleIntent(intent: ConversationIntent): Promise<void> {
    if (this.#disposed) {
      return;
    }
    if (intent.kind === "setContainerMode") {
      await this.#setContainerMode(intent.enabled);

      return;
    }
    // The view hides the microphone where omp cannot reach it or the user turned it off; a start
    // sent anyway goes nowhere.
    if (
      intent.kind === "startDictation" &&
      (!this.#isDictationAvailable() || !this.options.settings.get("dictationEnabled"))
    ) {
      return;
    }
    const controller = this.#controller;
    if (!controller) {
      return;
    }
    if (intent.kind === "switchSession") {
      await this.switchSession(intent.path, controller);

      return;
    }
    if (intent.kind === "rewindToMessage") {
      await this.rewindToMessage(intent.sessionId, intent.displayId);

      return;
    }
    if (intent.kind === "navigateTree") {
      await this.navigateTree(intent.sessionId, intent.entryId);

      return;
    }
    if (intent.kind === "requestSessions") {
      const sessionFile = controller.snapshot().sessionState?.sessionFile;
      const sessions = sessionFile ? await new SessionRegistry().list(sessionFile) : [];
      if (this.#disposed) {
        return;
      }
      this.options.chatView.post({
        kind: "sessionResults",
        requestId: intent.requestId,
        sessions: sessions.map(({ path, title, firstMessage, modifiedAt }) => ({
          path,
          title,
          firstMessage,
          modifiedAt,
        })),
      });

      return;
    }

    await controller.handleIntent(intent);
  }

  /** Releases only process and session resources; the supplied editor and view are borrowed. */
  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#recoverySnapshot = undefined;
    this.#disposeSession();
  }

  /**
   * Restores the saved session, or starts fresh if its restore fails.
   *
   * @param clean whether to open a clean session instead of the saved one
   */
  async #start(clean = false): Promise<void> {
    const previousSessionFile =
      clean || this.#ignoresSavedSession
        ? undefined
        : this.#resumableInTab(this.options.selection.get());
    this.#hasShownMountWarnings = false;
    const launchFolder = this.options.workspace.workingFolder;
    const isLaunchFolderLocal = this.options.workspace.isWorkingFolderLocal;
    let restoreError: unknown;

    // Retry once without the bookmark, leaving the saved conversation intact.
    // If its model is unavailable, the fresh connection can reopen it using
    // the model selected by the CLI.
    try {
      for (const resumeSessionFile of [previousSessionFile, undefined]) {
        try {
          if (!resumeSessionFile) {
            this.options.workspace.select(launchFolder, isLaunchFolderLocal);
          }
          const started = await this.#openSession(resumeSessionFile);
          if (this.#disposed) {
            return;
          }
          if (
            started &&
            previousSessionFile &&
            !resumeSessionFile &&
            this.#controller &&
            restoreError !== undefined
          ) {
            await this.#recoverSessionModel(previousSessionFile, this.#controller, restoreError);
          }

          return;
        } catch (error) {
          if (this.#disposed) {
            return;
          }
          // A previous container that is still there blocks every launch, so nothing is retried.
          if (
            !resumeSessionFile ||
            error instanceof NoModelsConfiguredError ||
            error instanceof ContainerRemoveError
          ) {
            throw error;
          }
          this.options.logger.warn(
            `Could not restore the previous omp session: ${errorMessage(error)}`,
          );
          // A session removed during startup is an unavailable selection,
          // not a restore error to report after a fresh connection starts.
          const header = await readSessionHeader(resumeSessionFile);
          if (this.#disposed) {
            return;
          }
          restoreError = header?.sessionId ? error : undefined;
        }
      }
    } catch (error) {
      if (!this.#disposed) {
        this.#reportStartFailure("startup", error);
      }
    }
  }

  /**
   * Restarts the CLI while retaining the current conversation on failure.
   *
   * @param clean whether the replacement opens a clean session instead of resuming the current one
   */
  async #restart(clean: boolean): Promise<void> {
    try {
      if (this.#startInFlight) {
        await this.#startInFlight;
      }
      if (this.#disposed) {
        return;
      }
      // A restart during startup waits for it, so the startup retry cannot show the warnings again.
      this.#hasShownMountWarnings = false;

      // A manual first launch needs startup's broad restore fallback. Keep
      // established failed restarts on their narrower recovery path instead.
      if (!this.#hasConnected) {
        this.#publishConnection("locating");
        // Calling the private recovery avoids start() awaiting this restart.
        await this.#start(clean);

        return;
      }

      // Mark the current conversation disconnected before replacing its
      // process. Keep the snapshot visible and retain its session path so a
      // failed replacement can be retried without losing the conversation.
      // A clean replacement drops that path, so a retry opens a clean session too.
      const controller = this.#controller;
      controller?.prepareRestart();
      const recovery = controller?.snapshot() ?? this.#recoverySnapshot;
      this.#recoverySnapshot =
        clean && recovery ? { ...recovery, sessionState: undefined } : recovery;
      this.#publishConnection("starting");
      const lastSessionFile = clean
        ? undefined
        : this.#resumableInTab(
            controller?.snapshot().sessionState?.sessionFile ??
              (this.#ignoresSavedSession ? undefined : this.options.selection.get()) ??
              this.#recoverySnapshot?.sessionState?.sessionFile,
          );
      this.#disposeSession();
      if (this.#disposed) {
        return;
      }

      try {
        await this.#openSession(lastSessionFile);

        return;
      } catch (error) {
        if (this.#disposed) {
          return;
        }
        if (error instanceof ContainerRemoveError) {
          throw error;
        }
        // A missing session opens a fresh conversation silently. An unavailable
        // model instead permits reopening the saved session with the fresh
        // CLI's selected model.
        const missingSession =
          lastSessionFile !== undefined && !(await readSessionHeader(lastSessionFile))?.sessionId;
        if (this.#disposed) {
          return;
        }
        if (
          lastSessionFile &&
          (missingSession ||
            (error instanceof RpcCommandError && error.code === "session_model_unavailable"))
        ) {
          await this.#openSession(undefined);
          if (this.#disposed || !this.#controller || missingSession) {
            return;
          }
          await this.#recoverSessionModel(lastSessionFile, this.#controller, error);

          return;
        }
        throw error;
      }
    } catch (error) {
      if (!this.#disposed) {
        this.#reportStartFailure("restart", error);
      }
    }
  }

  /**
   * Locates or launches one CLI process, retaining a terminal snapshot if its
   * connection cannot become ready.
   *
   * @param resumeSessionFile the session file to resume, if available
   * @returns whether the CLI connection became ready
   */
  async #openSession(resumeSessionFile: string | undefined): Promise<boolean> {
    // Two omp processes must never write the same session, so the previous container goes first.
    // Without one, nothing is awaited, so the launch inputs are still read in the caller's tick.
    if (this.#previousContainer) {
      await this.#removePreviousContainer();
      if (this.#disposed) {
        return false;
      }
    }

    // Pick the mode before anything is located; a resumed session keeps the mode it ran in.
    const resumeFile = this.#chooseMode(resumeSessionFile);

    // A container launch yields its own start invocation; host mode locates the CLI.
    this.#startedCli = undefined;
    const cliSpec = this.#isContainerMode
      ? await this.#launchContainer(resumeFile)
      : await this.#hostCliSpec(resumeFile);
    if (!cliSpec) {
      return false;
    }
    // Remember which omp this start runs, so a failed startup can say how to update it.
    this.#startedCli = { container: this.#isContainerMode === true, version: cliSpec.version };
    this.#warnIfOutdated(this.#startedCli);

    // Spawn the CLI and watch for an early exit.
    const launched = await this.#startTransport(cliSpec);
    if (!launched) {
      return false;
    }

    // Build the controller and complete the handshake.
    let connected = false;
    const controller = await this.#connectController(launched, () => connected);
    if (!controller) {
      return false;
    }

    await this.#followSessionFolder(controller, false);
    if (this.#disposed || controller !== this.#controller) {
      return false;
    }
    connected = true;
    this.#publishReadySession(controller);

    return true;
  }

  /**
   * Picks the mode of the next launch. Windows hosts always run on the host. A resumed session
   * keeps the mode its path records, and the tab keeps that mode for its later clean launches; a
   * session of another container runtime is not resumed. A clean launch follows the tab's mode;
   * the tab's first clean launch takes `omp.container.enabled` and keeps it.
   *
   * @param resumeSessionFile the session file to resume, if any
   * @returns the session file to resume, or undefined when the launch opens a clean session
   */
  #chooseMode(resumeSessionFile: string | undefined): string | undefined {
    const label = resumeSessionFile
      ? containerSessionLabel(this.#home, resumeSessionFile)
      : undefined;

    // Windows hosts ignore the container settings.
    if (this.#platform === "win32") {
      if (
        label !== undefined ||
        (this.#containerOverride ?? this.options.settings.get("containerEnabled"))
      ) {
        this.options.logger.info(
          "Container mode is not available on Windows; omp runs on the host.",
        );
      }
      this.#isContainerMode = false;

      return resumeSessionFile;
    }

    // A clean launch follows the tab's mode; the first one pins the setting, so changing it
    // later moves only new tabs.
    if (!resumeSessionFile) {
      this.#isContainerMode = this.#containerOverride ??=
        this.options.settings.get("containerEnabled");

      return undefined;
    }

    // The session path records the mode, so nothing else needs to be stored.
    this.#isContainerMode = this.#containerOverride = label !== undefined;
    const currentLabel = runtimeLabel(this.options.settings.get("containerRuntime"));
    if (label === undefined || label === currentLabel) {
      return resumeSessionFile;
    }

    // A session of another runtime lives in that runtime's state; open a clean one instead.
    this.options.logger.info(
      `The saved session ran with container runtime ${label}; opening a new session with ${currentLabel}.`,
    );
    this.options.notifier.info(
      l10n.t(
        "{0}: the saved session ran with container runtime {1}. A new session was opened with {2}.",
        EXTENSION_DISPLAY_NAME,
        label,
        currentLabel,
      ),
    );

    return undefined;
  }

  /**
   * Builds the host CLI invocation: adopts the saved session's folder, locates the CLI and adds
   * the RPC arguments.
   *
   * @param resumeSessionFile the session file to resume, if any
   * @returns the invocation, or undefined when disposed or the CLI was not found
   */
  async #hostCliSpec(resumeSessionFile: string | undefined): Promise<CliSpec | undefined> {
    // Validate the saved session and adopt its folder before launching. Without one, the
    // launch inputs below are read in the same tick, before any pending settings change lands.
    const resumeFile = resumeSessionFile
      ? await this.#resolveResumeFile(resumeSessionFile)
      : undefined;
    if (resumeFile === false) {
      return undefined;
    }

    // Read the launch inputs once for discovery and the CLI invocation.
    const cliPath = this.options.settings.get("cliPath");
    const additionalArgs = this.options.settings.get("additionalArgs");

    // Locate the CLI first.
    const cliSpec = await this.#locateCli(cliPath);
    if (!cliSpec) {
      return undefined;
    }

    // Add the RPC arguments for the primary and additional workspace folders, the user's extra
    // arguments, and any session to resume. The transport inherits the process environment;
    // these overrides disable color so stdout remains valid newline-delimited JSON.
    return {
      ...cliSpec,
      args: buildRpcArgs(cliSpec.args, {
        primaryFolder: this.options.workspace.workingFolder,
        // Include the launch folder too: a resumed session can adopt another cwd.
        additionalFolders: this.options.workspace.all(),
        additionalArgs,
        resumeSessionFile: resumeFile,
      }),
      cwd: this.options.workspace.workingFolder,
      env: getNoColorEnvVars(),
    };
  }

  /**
   * Creates the container that runs omp: checks the folders and the image, resolves the mounts,
   * runs the restore check on a resumed session's folder, connects the host broker when host
   * credentials are on, and launches through the container launcher. Never falls back to the host.
   *
   * @param resumeSessionFile the container session file to resume, if any
   * @returns the invocation that starts the container, or undefined when disposed meanwhile
   * @throws ContainerFolderRequiredError when no folder is open or the working folder does not exist
   * @throws ContainerFolderNotLocalError when the working folder is a virtual workspace folder
   * @throws ContainerImageMissingError when no image is set
   * @throws ContainerFolderNotMountedError when the working folder is not visible in the container
   */
  async #launchContainer(resumeSessionFile: string | undefined): Promise<CliSpec | undefined> {
    // Read the launch inputs in the same tick, before any pending settings change lands.
    const { settings, workspace } = this.options;
    // The registry types a string setting by its default, so these are widened to any string.
    const runtimeSetting: string = settings.get("containerRuntime");
    const image = settings.get("containerImage").trim();
    const mapping: string = settings.get("containerUserMapping");
    const globalMounts = settings.get("containerGlobalMounts");
    const useHostCredentials = settings.get("containerUseHostCredentials");
    const additionalArgs = settings.get("additionalArgs");
    const relabel = settings.get("containerSelinuxRelabel");
    const folders = workspace.all();
    const localFolders = workspace.localFolders();
    const virtualFolders = workspace.virtualFolders();

    // Container mode needs an open folder and an image.
    if (folders.length === 0) {
      throw new ContainerFolderRequiredError(l10n.t("Open a folder to use container mode"));
    }
    if (!image) {
      throw new ContainerImageMissingError(
        l10n.t("Set `omp.container.image` to use container mode"),
      );
    }

    // A resumed session runs in the folder it recorded, once the restore check below accepts it.
    const header = resumeSessionFile ? await readSessionHeader(resumeSessionFile) : undefined;
    if (this.#disposed) {
      return undefined;
    }
    const resumeFile = header?.sessionId ? resumeSessionFile : undefined;
    if (resumeSessionFile && !resumeFile) {
      this.options.logger.debug("The saved omp session is unavailable; starting a new session.");
    }
    const recordedFolder = resumeFile ? header?.cwd : undefined;
    const workingFolder = recordedFolder ?? workspace.workingFolder;
    const notMountedMessage =
      recordedFolder !== undefined
        ? l10n.t("The session folder `{0}` is not mounted in the container", workingFolder)
        : l10n.t("The working folder `{0}` is not mounted in the container", workingFolder);

    // A virtual folder's path can match a local one, so the container never runs in it.
    if (recordedFolder === undefined && !workspace.isWorkingFolderLocal) {
      throw new ContainerFolderNotLocalError(
        l10n.t("The working folder `{0}` is not a local folder", workingFolder),
      );
    }

    // The working folder must be enterable; its real path names a clean session's folder.
    const realWorkingFolder = await enterableRealPath(workingFolder);
    if (this.#disposed) {
      return undefined;
    }
    if (!realWorkingFolder) {
      throw recordedFolder !== undefined
        ? new ContainerFolderNotMountedError(notMountedMessage)
        : new ContainerFolderRequiredError(
            l10n.t("The working folder `{0}` does not exist", workingFolder),
          );
    }
    const sessionDir = resumeFile
      ? dirname(resumeFile)
      : containerSessionDir(this.#home, runtimeLabel(runtimeSetting), realWorkingFolder);

    // Resolve the mounts over the local folders, with the working folder's project mounts first.
    const resolved = await resolveMounts({
      home: this.#home,
      workspaceFolders: localFolders,
      sessionDir,
      globalMounts,
      projectMounts: settings.readLevels("containerProjectMounts", [
        workingFolder,
        ...folders.filter((folder) => folder !== workingFolder),
      ]),
      relabel,
    });
    const { mounts } = resolved;
    // Virtual workspace folders are never mounted, even when a local folder has the same path.
    const warnings = [
      ...virtualFolders.map((folder) =>
        l10n.t("The workspace folder `{0}` is not a local folder and is not mounted.", folder),
      ),
      ...resolved.warnings,
    ];
    if (this.#disposed) {
      return undefined;
    }

    // The container must see the working folder at the same path; never add a mount for it.
    if (!(await isFolderMounted(workingFolder, realWorkingFolder, mounts))) {
      throw new ContainerFolderNotMountedError(notMountedMessage);
    }
    if (this.#disposed) {
      return undefined;
    }

    // Adopt the recorded folder once the container is known to see it.
    if (recordedFolder !== undefined) {
      workspace.select(recordedFolder);
    }

    // Log the skipped mount paths at every launch, and tell the user once per start or restart.
    for (const warning of warnings) {
      this.options.logger.warn(warning);
    }
    if (warnings.length > 0 && !this.#hasShownMountWarnings) {
      this.#hasShownMountWarnings = true;
      this.options.notifier.warn(warnings.join(" "));
    }

    // The sessions folder is bind-mounted, so it must exist on the host.
    await mkdir(sessionDir, { recursive: true });
    const broker = useHostCredentials ? await this.options.authBroker.connect() : undefined;
    if (this.#disposed) {
      return undefined;
    }

    // Launch the container; disposing the session cancels the launch or removes the container.
    const abort = new AbortController();
    this.#containerAbort = abort;
    const runtime =
      runtimeSetting === "~" || runtimeSetting.startsWith("~/")
        ? join(this.#home, runtimeSetting.slice(1))
        : runtimeSetting;

    // A window that just closed may still be shutting down this tab's last container.
    if (!this.#hasCheckedConversationContainers) {
      await this.#awaitConversationContainers(runtime, abort.signal);
      if (this.#disposed) {
        return undefined;
      }
    }
    let launch: ContainerLaunch;
    try {
      launch = await this.options.containerLauncher.launch({
        runtime,
        image,
        userMapping: mapping === "user" || mapping === "keep-id" ? mapping : "none",
        home: this.#home,
        workingFolder,
        mounts,
        ompArgs: buildRpcArgs([], {
          primaryFolder: workingFolder,
          additionalFolders: folders,
          resumeSessionFile: resumeFile,
          sessionDir,
          additionalArgs,
        }),
        broker,
        signal: abort.signal,
        conversationId: this.options.conversationId,
      });
    } catch (error) {
      if (abort.signal.aborted) {
        return undefined;
      }
      throw error;
    }
    if (abort.signal.aborted) {
      this.#removeUnstartedContainer(launch);

      return undefined;
    }
    this.#containerLaunch = launch;

    // Report the container at every start; the snapshot carries the same details.
    this.#containerDetails = {
      name: launch.name,
      runtime,
      image,
      mounts,
      brokerPort: broker?.port,
    };
    this.#logContainer(this.#containerDetails);

    return launch.spec;
  }

  /**
   * Writes the container details to the output; never the broker token.
   *
   * @param details the container the tab runs in
   */
  #logContainer(details: ContainerDetails): void {
    const broker = details.brokerPort === undefined ? "off" : `127.0.0.1:${details.brokerPort}`;
    this.options.logger.info(
      `Container: name=${details.name}, runtime=${details.runtime}, image=${details.image}, host broker=${broker}`,
    );
    for (const mount of details.mounts) {
      const source = mount.hostPath ?? `volume ${mount.volume}`;
      this.options.logger.info(
        `Container mount: ${source} -> ${mount.containerPath} [${mount.flags.join(",")}] (${mount.source})`,
      );
    }
  }

  /**
   * Switches the tab between host and container mode by relaunching omp with a clean session.
   * Refused on Windows hosts and while a running session has messages, streams or a prompt on its way.
   *
   * @param enabled whether the tab runs omp in a container; untrusted input from the view
   */
  async #setContainerMode(enabled: unknown): Promise<void> {
    // The view is untrusted, and Windows hosts have no container mode.
    if (typeof enabled !== "boolean") {
      this.options.logger.warn("Ignored a container mode change: the value is not a boolean.");

      return;
    }
    if (this.#platform === "win32") {
      this.options.logger.warn("Ignored a container mode change: not available on Windows.");

      return;
    }

    // Judge the session omp ends up with: a starting or restarting one loads its entries late.
    while (this.#startInFlight || this.#restartInFlight) {
      await (this.#startInFlight ?? this.#restartInFlight);
    }
    if (this.#disposed) {
      return;
    }

    // After the first message the session keeps its mode, and a prompt omp has not shown yet
    // counts as one. After a failed start, the retained conversation counts.
    const snapshot = this.#controller?.snapshot() ?? this.#recoverySnapshot;
    if (
      this.#controller?.hasPendingPrompt() ||
      (snapshot &&
        (snapshot.entries.length > 0 || snapshot.isStreaming || snapshot.pendingQueue.length > 0))
    ) {
      this.options.logger.warn("Ignored a container mode change: the session is not clean.");

      return;
    }

    // The choice lasts for this tab only.
    this.#containerOverride = enabled;
    await this.restart(true);

    // After a failed switch the saved session still ran in the other mode, so a later restart
    // must not resume it: that would switch the tab back. A ready session saved its own file.
    if (this.#disposed || this.#controller) {
      return;
    }
    this.#ignoresSavedSession = true;
    try {
      await this.options.selection.update(undefined);
    } catch (error) {
      this.options.logger.warn(`Could not clear the saved omp session: ${errorMessage(error)}`);
    }
  }

  /**
   * Validates the saved session file and adopts its working folder.
   *
   * @param resumeSessionFile the saved session file, if any
   * @returns the file to resume (undefined when stale or absent), or false when disposed meanwhile
   */
  async #resolveResumeFile(
    resumeSessionFile: string | undefined,
  ): Promise<string | undefined | false> {
    // A stale bookmark must not prevent the workspace from opening a fresh session.
    if (!resumeSessionFile) {
      return resumeSessionFile;
    }
    const header = await readSessionHeader(resumeSessionFile);
    if (this.#disposed) {
      return false;
    }
    let resolved: string | undefined = resumeSessionFile;
    if (!header?.sessionId) {
      this.options.logger.debug("The saved omp session is unavailable; starting a new session.");
      resolved = undefined;
    }
    if (header?.cwd) {
      await this.#adoptSessionFolder(header.cwd);
    }

    return resolved;
  }

  /**
   * Locates the CLI; an unavailable installation leaves the view and commands
   * active so the user can configure it and restart.
   *
   * @param cliPath the configured CLI path
   * @returns the CLI spec, or undefined when disposed or the CLI was not found
   */
  async #locateCli(cliPath: string): Promise<CliSpec | undefined> {
    let cliSpec: CliSpec;
    try {
      cliSpec = await this.options.locator.locate(cliPath);
    } catch (error) {
      if (this.#disposed) {
        return undefined;
      }
      if (error instanceof CliNotFoundError) {
        this.options.logger.warn(`omp CLI discovery failed: ${error.message}`);
        this.#publishConnection("dead", error.message);

        return undefined;
      }
      throw error;
    }
    if (this.#disposed) {
      return undefined;
    }

    return cliSpec;
  }

  /**
   * Warns once per mode, omp version and window that the CLI is older than the
   * release the extension is built for. The CLI still starts: an incompatible
   * one fails during the handshake or later in startup.
   *
   * @param cli the mode and version of the omp this start runs
   */
  #warnIfOutdated(cli: StartedCli): void {
    const key = `${cli.container ? "container" : "host"}:${cli.version}`;
    if (
      !isOlderVersion(cli.version, RECOMMENDED_CLI_VERSION) ||
      this.options.warnedCliVersions.has(key)
    ) {
      return;
    }
    this.options.warnedCliVersions.add(key);
    this.options.notifier.warn(
      l10n.t(
        "omp {0} is older than {1}, the version this extension is built for. Some features may not work. {2}",
        cli.version,
        RECOMMENDED_CLI_VERSION,
        updateAdvice(cli.container),
      ),
    );
  }

  /**
   * Builds the transport and client, then spawns the CLI.
   *
   * @param cliSpec the complete CLI invocation, arguments included
   * @returns the started client with its early-exit observer, or undefined when disposed meanwhile
   * @throws CliLaunchError when the process cannot be spawned
   */
  async #startTransport(cliSpec: CliSpec): Promise<LaunchedCli | undefined> {
    // A child logger identifies transport messages in the Output panel.
    const transport = new StdioAgentTransportAdapter(cliSpec, this.options.logger.child("rpc"));
    this.#transport = transport;
    // Subscribe before spawning so even the first ready frame and an early
    // process exit are observed. The client also owns handshake deadlines and
    // transport subscriptions, which must be released on a launch failure.
    let client: OmpClient;
    try {
      client = new OmpClient(transport, this.options.logger.child("client"));
    } catch (error) {
      this.#disposeSession();
      if (this.#disposed) {
        return undefined;
      }
      throw error;
    }
    this.#client = client;
    let earlyExit: AgentExit | undefined;
    const earlyExitSubscription = transport.onExit((info) => {
      earlyExit = info;
    });

    // Spawn the process; a launch failure reaches the caller, which reports it.
    try {
      await transport.start();
    } catch (error) {
      earlyExitSubscription.dispose();
      this.#disposeSession();
      if (this.#disposed) {
        return undefined;
      }
      throw error;
    }
    if (this.#disposed) {
      earlyExitSubscription.dispose();
      this.#disposeSession();

      return undefined;
    }

    return { client, earlyExit: () => earlyExit, earlyExitSubscription };
  }

  /**
   * Creates the session controller, wires its subscriptions and connects it.
   * Releases the early-exit subscription on every path.
   *
   * @param launched the started client and its early-exit observer
   * @param isConnected reports whether the session has been published as ready
   * @returns the connected controller, or undefined when disposed or superseded
   */
  async #connectController(
    launched: LaunchedCli,
    isConnected: () => boolean,
  ): Promise<SessionController | undefined> {
    const { client, earlyExit, earlyExitSubscription } = launched;
    // The transcript store owns adapted conversation messages; the approval
    // router associates approval requests with active tools. The controller
    // brings them together with the RPC client and the editor capabilities.
    let controller: SessionController | undefined;
    try {
      controller = new SessionController(
        client,
        new TranscriptStore(),
        new ApprovalRouter(),
        this.options.settings,
        this.options.editor,
        this.options.workspace,
        this.options.hostTools,
        this.options.hostUris,
        this.options.notifier,
        this.options.logger.child("session"),
      );
      this.#controller = controller;
      this.#deltaSubscription = controller.onDelta((delta) => {
        // Before the session is published, only dialogs reach the view: omp may wait on them to start.
        if (
          (!isConnected() && !STARTUP_DIALOG_DELTAS[delta.kind]) ||
          this.#disposed ||
          !controller ||
          controller !== this.#controller
        ) {
          return;
        }
        this.options.chatView.post({ kind: "delta", delta });
        if (delta.kind === "sessionState") {
          this.#rememberSessionSelection(controller, delta.value.sessionFile);
        }
        if (changesAttention(delta)) {
          this.#notifyAttention(controller.snapshot());
        }
      });
      this.#outboundSubscription = controller.onOutboundMessage((message) => {
        if (!this.#disposed && controller === this.#controller) {
          this.options.chatView.post(message);
        }
      });
      // Connecting can fail after resources have been constructed. The catch
      // path must release the partial connection as well as retain a snapshot
      // that explains the failure to the user.
      await controller.connect();
    } catch (error) {
      if (this.#disposed) {
        this.#disposeSession();

        return undefined;
      }
      if (!controller) {
        this.#disposeSession();
        throw error;
      }
      // Publish terminal startup state even when no conversation has connected.
      controller.prepareRestart();
      const recoverySnapshot = (this.#recoverySnapshot ??= controller.snapshot());
      this.#postSnapshot(recoverySnapshot);
      this.#notifyAttention(recoverySnapshot);
      this.#disposeSession();
      const exit = earlyExit();
      if (exit && /no models available/i.test(exit.stderrTail)) {
        throw new NoModelsConfiguredError(exit.stderrTail);
      }
      const unavailableModel = exit?.stderrTail.match(SESSION_MODEL_UNAVAILABLE_RE)?.[1];
      if (unavailableModel) {
        throw new RpcCommandError(
          "session_model_unavailable",
          `Could not restore model ${unavailableModel}`,
        );
      }
      // Keep omp's last output with the failure, so the report can show why it stopped; the
      // unavailable-model error keeps its type for the restart's recovery.
      if (
        exit?.stderrTail &&
        !(error instanceof RpcCommandError && error.code === "session_model_unavailable")
      ) {
        throw new CliLaunchError(errorMessage(error), exit.stderrTail);
      }
      throw error;
    } finally {
      earlyExitSubscription.dispose();
    }

    if (!controller || this.#disposed || controller !== this.#controller) {
      this.#disposeSession();

      return undefined;
    }

    return controller;
  }

  /**
   * Publishes a complete snapshot once the replacement is ready.
   *
   * @param controller the connected session controller
   */
  #publishReadySession(controller: SessionController): void {
    // The view may attach later, so the webview-ready handshake can request
    // the snapshot again rather than relying on deltas that arrived before
    // the script was listening.
    const snapshot = controller.snapshot();
    this.#hasConnected = true;
    this.#ignoresSavedSession = false;
    this.#rememberSessionSelection(controller, snapshot.sessionState?.sessionFile);
    this.#recoverySnapshot = undefined;
    this.#postSnapshot(snapshot);
    this.#notifyAttention(snapshot);

    this.options.logger.info(
      `Session ready: sessionId=${snapshot.sessionState?.sessionId}, entries=${snapshot.entries.length}`,
    );
  }

  /**
   * Recovers only the CLI's unavailable-saved-model error with the active model.
   *
   * @param sessionFile the saved session file to reopen
   * @param controller the active session controller
   * @param error the failure that triggered recovery
   */
  async #recoverSessionModel(
    sessionFile: string,
    controller: SessionController,
    error: unknown,
  ): Promise<void> {
    // The disconnected banner owns uncertain-session errors; do not report
    // that the current conversation is still usable when the connection died.
    if (
      this.#disposed ||
      controller !== this.#controller ||
      controller.snapshot().connectionState === "dead"
    ) {
      return;
    }

    // Only the CLI's unavailable-model error permits an automatic model
    // override. Other failures leave the current conversation unchanged.
    const unavailableModel = SESSION_MODEL_UNAVAILABLE_RE.exec(errorMessage(error))?.[1];
    const model = controller.snapshot().sessionState?.model;
    if (!unavailableModel || !model) {
      this.options.notifier.error(
        l10n.t(
          "{0}: could not restore the session — {1}. The current session is still available.",
          EXTENSION_DISPLAY_NAME,
          errorMessage(error),
        ),
      );

      return;
    }

    // Warn only after the CLI successfully reopens the saved conversation;
    // showing the notification must not block recovery.
    try {
      const reopened = await controller.switchSession(sessionFile, model);
      if (this.#disposed || controller !== this.#controller) {
        return;
      }
      if (reopened) {
        await this.#followSessionFolder(controller);
        this.options.notifier.warn(
          l10n.t(
            "{0}: saved model {1} is unavailable. Resumed using {2}/{3}.",
            EXTENSION_DISPLAY_NAME,
            unavailableModel,
            model.provider,
            model.id,
          ),
        );
      }
    } catch (recoveryError) {
      if (this.#disposed || controller !== this.#controller) {
        return;
      }
      this.options.logger.warn(
        `Could not reopen the previous omp session: ${errorMessage(recoveryError)}`,
      );
      if (controller.snapshot().connectionState === "dead") {
        return;
      }
      this.options.notifier.error(
        l10n.t(
          "{0}: the previous session could not be reopened. The current session is still available.",
          EXTENSION_DISPLAY_NAME,
        ),
      );
    }
  }

  /**
   * Persists a ready controller's current saved session without blocking UI updates. A container
   * tab never saves a session outside the container sessions folder, and forgets the saved one
   * then, so a reload cannot reopen a session of the other mode.
   *
   * @param controller the active session controller
   * @param sessionFile the session file to remember
   */
  #rememberSessionSelection(controller: SessionController, sessionFile: string | undefined): void {
    if (this.#disposed || controller !== this.#controller) {
      return;
    }
    const remembered = this.#resumableInTab(sessionFile);
    if (remembered === this.options.selection.get()) {
      return;
    }

    // Remember selection changes without copying conversation data. A failed
    // persistence write must not discard an otherwise usable connection.
    void Promise.resolve(this.options.selection.update(remembered)).then(undefined, (error) => {
      if (!this.#disposed) {
        this.options.logger.warn(
          `Could not remember the active omp session: ${errorMessage(error)}`,
        );
      }
    });
  }

  /**
   * Checks a session file the tab is about to resume or save. A container tab keeps only files
   * under the container sessions folder: omp arguments such as `--session-dir` can put a session
   * elsewhere, and its path would then reopen the tab on the host. A session of another runtime
   * passes, so choosing the mode can report it. A rejected file that is also the saved one is
   * cleared.
   *
   * @param sessionFile the session file, if any
   * @returns the file, or undefined when the tab must not resume it
   */
  #resumableInTab(sessionFile: string | undefined): string | undefined {
    // Only a container tab restricts where its sessions live.
    if (
      !sessionFile ||
      this.#containerOverride !== true ||
      containerSessionLabel(this.#home, sessionFile) !== undefined
    ) {
      return sessionFile;
    }

    // Ignore the file, and forget it when it is the saved one; log each path once.
    if (sessionFile !== this.#ignoredSessionFile) {
      this.#ignoredSessionFile = sessionFile;
      this.options.logger.info("Ignored an omp session outside the container sessions folder.");
    }
    if (sessionFile === this.options.selection.get()) {
      void Promise.resolve(this.options.selection.update(undefined)).then(undefined, (error) => {
        if (!this.#disposed) {
          this.options.logger.warn(`Could not clear the saved omp session: ${errorMessage(error)}`);
        }
      });
    }

    return undefined;
  }

  /**
   * Adopts an enterable session directory, matching the CLI's resume fallback. In a container,
   * omp can only enter a directory mounted at the same path, so only such a directory is adopted.
   *
   * @param folder the directory recorded in the session header
   */
  async #adoptSessionFolder(folder: string): Promise<void> {
    // The CLI keeps its current directory when the saved directory is unavailable.
    const realFolder = await enterableRealPath(folder);
    const mounts = this.#containerDetails?.mounts;
    if (
      realFolder &&
      (!mounts || (await isFolderMounted(folder, realFolder, mounts))) &&
      !this.#disposed
    ) {
      this.options.workspace.select(folder);
    }
  }

  /**
   * Aligns editor services with the session that the CLI actually opened.
   *
   * @param controller the connection whose session was loaded
   * @param publish whether the view needs a replacement snapshot
   */
  async #followSessionFolder(controller: SessionController, publish = true): Promise<void> {
    const sessionFile = controller.snapshot().sessionState?.sessionFile;
    const header = sessionFile ? await readSessionHeader(sessionFile) : undefined;
    if (this.#disposed || controller !== this.#controller) {
      return;
    }
    if (header?.cwd) {
      await this.#adoptSessionFolder(header.cwd);
    }
    if (publish && !this.#disposed && controller === this.#controller) {
      this.#postSnapshot(controller.snapshot());
    }
  }

  /**
   * Publishes a complete connection snapshot, retaining any conversation.
   *
   * @param state the connection state
   * @param error the actionable failure, when disconnected
   * @param stderrTail the last error output of the failed start, shown below the failure
   */
  #publishConnection(
    state: HostSnapshot["connectionState"],
    error?: string,
    stderrTail?: string,
  ): void {
    // Preserve the last conversation while replacing its connection state.
    const previous = this.#recoverySnapshot;
    const snapshot: HostSnapshot = {
      entries: [],
      branchableEntryIds: [],
      activeTools: [],
      subagents: [],
      btwTopics: [],
      pendingApprovals: [],
      pendingGenericRequests: [],
      availableCommands: [],
      activeModeToggles: [],
      unavailableModeToggles: [],
      isStreaming: false,
      pendingQueue: [],
      conversationRevision: 0,
      isActiveTabAttachable: this.options.editor.isActiveTabAttachable(),
      ...previous,
      workingFolder: this.options.workspace.workingFolder,
      workspaceFolders: this.options.workspace.all(),
      connectionState: state,
      connectionError: error,
      processExit: stderrTail ? { code: null, stderrTail } : undefined,
    };
    this.#recoverySnapshot = snapshot;

    // Send the complete state so the view can also recover after a reload.
    this.#postSnapshot(snapshot);
    this.#notifyAttention(snapshot);
  }

  /**
   * Sends a complete snapshot to the view with the tab's container mode, so a reload restores it.
   *
   * @param state the host state to send
   */
  #postSnapshot(state: HostSnapshot): void {
    this.options.chatView.post({
      kind: "snapshot",
      state: {
        ...state,
        container: {
          isAvailable: this.#platform !== "win32",
          isEnabled: this.#isContainerEnabled(),
          details: this.#containerDetails,
        },
        isDictationAvailable: this.#isDictationAvailable(),
      },
    });
  }

  /**
   * Tells whether the tab runs, or will run, omp in a container.
   *
   * @returns true in container mode on a host that supports it
   */
  #isContainerEnabled(): boolean {
    return (
      this.#platform !== "win32" &&
      (this.#isContainerMode ?? this.options.settings.get("containerEnabled"))
    );
  }

  /**
   * Tells whether omp can reach the user's microphone: not in a remote window, and not from a
   * container, which has no microphone of its own.
   *
   * @returns true when the tab may dictate
   */
  #isDictationAvailable(): boolean {
    return this.options.isDictationAvailable && !this.#isContainerEnabled();
  }

  /**
   * Sends an attention-relevant snapshot to the composition root.
   *
   * @param state the current host state
   */
  #notifyAttention(state: HostSnapshot): void {
    this.options.onAttentionChange?.(state);
  }

  /**
   * Reports a startup failure while retaining any previous conversation.
   *
   * @param operation the operation that failed
   * @param error the failure to report
   */
  #reportStartFailure(operation: "startup" | "restart", error: unknown): void {
    // Keep the failure visible and retryable in the chat, with the runtime's, broker's or omp's last output.
    const stderrTail =
      error instanceof ContainerLaunchError ||
      error instanceof AuthBrokerError ||
      error instanceof CliLaunchError ||
      error instanceof ContainerRemoveError
        ? error.stderrTail
        : "";
    // An older omp, or one that cannot speak the protocol, may be the cause: say how to update it.
    const cli = this.#startedCli;
    const advice =
      cli &&
      (isOlderVersion(cli.version, RECOMMENDED_CLI_VERSION) ||
        (error instanceof RpcCommandError && error.code === "protocol_negotiation_failed"))
        ? ` ${updateAdvice(cli.container)}`
        : "";
    this.#publishConnection(
      "dead",
      error instanceof NoModelsConfiguredError
        ? l10n.t("omp has no model configured. Configure omp separately, then restart.")
        : operation === "startup"
          ? l10n.t("omp startup failed: {0}. Restart omp to retry.", errorMessage(error)) + advice
          : l10n.t("omp restart failed: {0}. Restart omp to retry.", errorMessage(error)) + advice,
      stderrTail,
    );
    if (error instanceof NoModelsConfiguredError) {
      this.options.logger.warn(
        `omp has no model configured — deferring session start.\n${error.stderrTail}`,
      );
      this.options.notifier.info(
        l10n.t(
          "{0}: omp has no model configured. Configure omp separately, then restart the CLI.",
          EXTENSION_DISPLAY_NAME,
        ),
      );

      return;
    }

    const prefix = operation === "startup" ? "omp startup failed" : "omp.restartCli failed";
    this.options.logger.error(
      `${prefix}: ${errorMessage(error)}${stderrTail ? `\n${stderrTail}` : ""}`,
    );
    // Name the cause in the popup itself, with the last line of that output, so the user does not
    // have to open the output channel.
    const lastOutputLine = stderrTail
      .split("\n")
      .map((line) => line.trim())
      .findLast((line) => line !== "");
    // The message's own closing period would run into the colon that adds the line.
    const reason = lastOutputLine
      ? `${errorMessage(error).replace(/\.$/, "")}: ${lastOutputLine}`
      : errorMessage(error);
    this.options.notifier.error(
      (operation === "startup"
        ? l10n.t(
            "{0}: startup failed — {1}. Use Restart CLI to try again.",
            EXTENSION_DISPLAY_NAME,
            reason,
          )
        : l10n.t("{0}: restart failed — {1}.", EXTENSION_DISPLAY_NAME, reason)) + advice,
    );
  }

  /**
   * Disposes resources created for the active or partially constructed connection.
   *
   * The runtime tracks resources during startup, before a connection has
   * finished assembling. Shutdown can therefore release a partially constructed
   * client or transport as well as a connected controller.
   */
  #disposeSession(): void {
    const deltaSubscription = this.#deltaSubscription;
    const outboundSubscription = this.#outboundSubscription;
    const controller = this.#controller;
    const client = this.#client;
    const transport = this.#transport;
    const containerAbort = this.#containerAbort;
    const containerLaunch = this.#containerLaunch;
    this.#deltaSubscription = undefined;
    this.#outboundSubscription = undefined;
    this.#controller = undefined;
    this.#client = undefined;
    this.#transport = undefined;
    this.#containerAbort = undefined;
    this.#containerLaunch = undefined;
    this.#containerDetails = undefined;
    deltaSubscription?.dispose();
    outboundSubscription?.dispose();
    controller?.dispose();
    client?.dispose();
    transport?.dispose();

    // Cancel a container still being created.
    containerAbort?.abort();
    if (!containerLaunch) {
      return;
    }

    // A container that never started goes at once. A started one goes after its attached client
    // exits, so omp ends on the closed input or the forwarded SIGTERM; the detached removal starts
    // now, because a closing window runs no later callback. The next launch waits for it.
    const clientPid = transport?.pid;
    if (clientPid === undefined) {
      this.#removeUnstartedContainer(containerLaunch);

      return;
    }
    const removal = containerLaunch.remove(clientPid);
    removal.catch((error: unknown) => {
      if (!this.#disposed) {
        this.options.logger.warn(
          `Could not remove container ${containerLaunch.name}: ${errorMessage(error)}`,
        );
      }
    });
    this.#previousContainer = { name: containerLaunch.name, launch: containerLaunch, removal };
  }

  /**
   * Removes a container omp never ran in, without waiting for the result.
   *
   * @param launch the created container
   */
  #removeUnstartedContainer(launch: ContainerLaunch): void {
    launch.remove().catch((error: unknown) => {
      if (!this.#disposed) {
        this.options.logger.warn(
          `Could not remove container ${launch.name}: ${errorMessage(error)}`,
        );
      }
    });
  }

  /**
   * Waits until no container labelled with this tab's conversation is left, so a tab reopened
   * after a window reload never runs next to the container the closed window is still shutting
   * down or removing.
   * The wait is bounded and holds only this tab, not other windows.
   *
   * @param runtime the runtime program or path
   * @param launchSignal cancels the listing when the tab closes
   * @returns resolves once none is left, or when the runtime is disposed meanwhile
   * @throws ContainerRemoveError when the runtime cannot list its containers or one is still there at the bound
   */
  async #awaitConversationContainers(runtime: string, launchSignal: AbortSignal): Promise<void> {
    // One deadline covers every listing and the waits between them.
    const deadline = new AbortController();
    const timeout = setTimeout(
      () => deadline.abort(),
      this.options.containerRemoveTimeoutMs ?? CONTAINER_REMOVE_TIMEOUT_MS,
    );
    const signal = AbortSignal.any([launchSignal, deadline.signal]);
    let remaining: readonly string[] | undefined;
    try {
      while (true) {
        // Clear the last answer so a stalled listing is distinct from a container still listed.
        signal.throwIfAborted();
        remaining = undefined;
        const listed = await this.options.containerLauncher.listConversationContainers(
          runtime,
          this.options.conversationId,
          signal,
        );
        signal.throwIfAborted();
        if (listed.length === 0) {
          this.#hasCheckedConversationContainers = true;

          return;
        }

        remaining = listed;
        await delay(CONTAINER_POLL_MS, undefined, { signal });
      }
    } catch (error) {
      // Closing the tab cancels silently. A deadline still explains what blocked the launch.
      if (launchSignal.aborted) {
        return;
      }
      if (deadline.signal.aborted) {
        throw new ContainerRemoveError(
          remaining
            ? l10n.t(
                "The previous container `{0}` of this tab is still there",
                remaining.join(", "),
              )
            : l10n.t(
                "The container runtime did not answer whether this tab's previous container is gone",
              ),
        );
      }
      throw new ContainerRemoveError(
        l10n.t("Could not check whether the previous container of this tab is gone"),
        error instanceof ContainerLaunchError ? error.stderrTail : errorMessage(error),
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Waits until the runtime confirms the previous container is gone, so two omp processes never
   * write the same session. The wait is bounded; a failed or late removal is tried again by the
   * next launch.
   *
   * @returns resolves once no previous container is left
   * @throws ContainerRemoveError when the removal fails or is not confirmed in time
   */
  async #removePreviousContainer(): Promise<void> {
    const previous = this.#previousContainer;
    if (!previous) {
      return;
    }

    // Race the removal against the bound; a late result is still observed, so it never goes unhandled.
    const removal = (previous.removal ??= previous.launch.remove());
    removal.catch(() => {});
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new ContainerRemoveError(
              l10n.t("The previous container `{0}` was not removed in time", previous.name),
            ),
          ),
        this.options.containerRemoveTimeoutMs ?? CONTAINER_REMOVE_TIMEOUT_MS,
      );
    });
    try {
      await Promise.race([removal, timeout]);
    } catch (error) {
      previous.removal = undefined;
      if (error instanceof ContainerRemoveError) {
        throw error;
      }
      throw new ContainerRemoveError(
        l10n.t("The previous container `{0}` could not be removed", previous.name),
        error instanceof ContainerLaunchError ? error.stderrTail : "",
      );
    } finally {
      clearTimeout(timer);
    }

    // Confirmed gone; the next launch has nothing to wait for.
    if (this.#previousContainer === previous) {
      this.#previousContainer = undefined;
    }
  }
}
