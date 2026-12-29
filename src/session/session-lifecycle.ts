// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import type { HostToolHandlerPort, HostUriHandlerPort } from "../ports/host-bridge";
import type { LoggerPort } from "../ports/platform";
import type { AgentExit } from "../ports/transport";
import type { WorkspacePort } from "../ports/workspace";
import { errorMessage, RpcCommandError, SESSION_MODEL_UNAVAILABLE_RE } from "../protocol/errors";
import type { HostDelta, HostSnapshot, SubagentSnapshot } from "../protocol/host-state";
import { isRecord } from "../protocol/json";
import type { OmpEvent, RpcCommand } from "../protocol/omp";
import type { OmpClient } from "../rpc/client";
import { isBtwRecord } from "../rpc/events";
import type { BtwStore } from "./btw-store";
import type { PendingRequests } from "./pending-requests";
import type { PromptQueue } from "./prompt-queue";
import type { SessionCommands } from "./session-commands";
import type { SessionEventRouter } from "./session-event-router";
import { messageDraft } from "./session-tree";
import type { StatePublisher } from "./state-publisher";
import { subagentSnapshotFromPayload, type SubagentStore } from "./subagent-store";
import type { TranscriptStore } from "./transcript-store";

/**
 * The connection state the webview renders.
 */
type ConnectionState = HostSnapshot["connectionState"];

// omp checks a requested model before it touches the session and sends this text without a code.
const REQUESTED_MODEL_NOT_FOUND_RE = /^Model not found: /;

/**
 * Owns the connection state of one controller: handshake, session changes,
 * process exits, and the interruption path that retires live work.
 *
 * Host tools and URI schemes are registered once because omp retains them
 * across session switches, branches and new sessions for the RPC process.
 */
export class SessionLifecycle {
  // Connection state exposed to the webview.
  #connectionState: ConnectionState = "ready";
  // Evidence of an unexpected CLI exit.
  #processExit: AgentExit | undefined;
  // Explanation of an uncertain conversation.
  #connectionError: string | undefined;
  // Counts the sessions left, so a side-question history read for an earlier one is dropped.
  #btwGeneration = 0;

  /**
   * Creates a lifecycle owner.
   *
   * @param client sends commands and answers blocking requests
   * @param hostTools declares the host tools registered with the CLI
   * @param hostUris declares the host URI schemes registered with the CLI
   * @param transcript retains and interrupts the displayed conversation
   * @param publisher holds token-level deltas for the frame timer
   * @param queue owns queued prompts and steering handoff
   * @param router owns turn state
   * @param commands owns session state
   * @param subagents owns the worker registry
   * @param btw owns the side questions
   * @param pendingRequests owns unanswered UI requests
   * @param rehydrate rebuilds the transcript for the new session
   * @param isDisposed reports whether the controller was disposed
   * @param closeSubagentView closes the open subagent view once omp accepted a session change
   * @param emit publishes state deltas
   * @param workspace exposes the current working directory and editor workspace roots
   * @param logger records a side-question history that could not be read
   */
  constructor(
    // Sends commands and answers blocking requests.
    private readonly client: OmpClient,
    // Declares host tools registered with the CLI.
    private readonly hostTools: HostToolHandlerPort,
    // Declares host URI schemes registered with the CLI.
    private readonly hostUris: HostUriHandlerPort,
    // Retains and interrupts the displayed conversation.
    private readonly transcript: TranscriptStore,
    // Holds token-level deltas for publication.
    private readonly publisher: StatePublisher,
    // Owns queued prompts and steering handoff.
    private readonly queue: PromptQueue,
    // Owns turn state.
    private readonly router: SessionEventRouter,
    // Owns session state.
    private readonly commands: SessionCommands,
    // Owns the worker registry.
    private readonly subagents: SubagentStore,
    // Owns the side questions of the session.
    private readonly btw: BtwStore,
    // Owns unanswered UI requests.
    private readonly pendingRequests: PendingRequests,
    // Rebuilds the transcript after a session change.
    private readonly rehydrate: () => Promise<void>,
    // Reports whether the controller was disposed.
    private readonly isDisposed: () => boolean,
    // Closes the open subagent view once omp accepted a session change.
    private readonly closeSubagentView: () => void,
    // Publishes state deltas.
    private readonly emit: (delta: HostDelta) => void,
    // Supplies workspace roots restored after creating a conversation.
    private readonly workspace: Pick<WorkspacePort, "all" | "workingFolder">,
    // Records a side-question history that could not be read.
    private readonly logger: LoggerPort,
  ) {}

  /**
   * Reports the current connection state.
   *
   * @returns the state the webview renders
   */
  get connectionState(): ConnectionState {
    return this.#connectionState;
  }

  /**
   * Reports the recorded process exit, if the CLI died.
   *
   * @returns exit evidence, or undefined while the process is alive
   */
  get processExit(): AgentExit | undefined {
    return this.#processExit;
  }

  /**
   * Reports why the displayed conversation is uncertain.
   *
   * @returns the uncertainty message, or undefined
   */
  get connectionError(): string | undefined {
    return this.#connectionError;
  }

  /**
   * Whether this controller cannot safely accept or publish live session work.
   *
   * @returns true after disposal, disconnection or an unexpected process exit
   */
  isInactive(): boolean {
    return this.isDisposed() || this.#processExit !== undefined || this.#connectionState === "dead";
  }

  /**
   * Updates the connection state and mirrors it to the webview.
   *
   * @param state the new connection state
   */
  setConnectionState(state: ConnectionState): void {
    // Avoid reviving a disposed or interrupted connection.
    if (this.isDisposed() || (this.isInactive() && state !== "dead")) {
      return;
    }

    // Publish the state alongside any recorded failure evidence.
    this.#connectionState = state;
    this.emit({
      kind: "connectionState",
      value: state,
      ...(this.#processExit ? { processExit: this.#processExit } : {}),
      ...(this.#connectionError ? { connectionError: this.#connectionError } : {}),
    });
  }

  /**
   * Loads session state and history and registers host tools and URI schemes.
   *
   * Call after the handshake. omp retains these registrations for the RPC
   * process, so session changes do not need to register them again.
   *
   * @returns resolves once the connection is ready
   */
  async connect(): Promise<void> {
    // Mark the connection as handshaking before accepting session work.
    this.setConnectionState("handshaking");

    // IMPORTANT: this message enables "delta" mode, which generates incremental
    // messages where the latter doesn't carry the full previous message history,
    // but only the new part. It reduces dramatically the text exchanged between
    // CLI and extension.
    await this.client.send({ type: "set_event_filter", events: null, messageUpdates: "delta" });

    // Load session state and history before exposing the connection.
    const sessionState = await this.client.send({ type: "get_state" });
    this.commands.clearToggles();
    this.commands.apply(sessionState);
    await this.rehydrate();

    // Host tools and URI schemes attach to the RPC process, not the session, so
    // registering them once here covers every later session switch.
    await this.client.send({ type: "set_host_tools", tools: [...this.hostTools.definitions()] });
    await this.client.send({ type: "set_host_uri_schemes", schemes: [...this.hostUris.schemes()] });
    await this.client.send({ type: "set_subagent_subscription", level: "progress" });
    await this.#restoreSubagents();
    await this.#loadBtwHistory();
    this.setConnectionState("ready");
  }

  /**
   * Settles live session work before its connection is replaced.
   */
  prepareRestart(): void {
    if (this.isInactive()) {
      return;
    }

    // Preserve the transcript while making the retained view unavailable.
    this.#interrupt("Interrupted because omp is restarting.");
  }

  /**
   * Retains the conversation and retires work that can no longer finish.
   *
   * @param info the unexpected process exit evidence
   */
  handleExit(info: AgentExit): void {
    // Ignore exits after the lifecycle has already been retired.
    if (this.isInactive()) {
      return;
    }

    // Retain exit evidence before interrupting live work.
    this.#processExit = info;
    this.#interrupt("Interrupted because omp exited.");
  }

  /**
   * Starts a brand new session and rehydrates its transcript.
   *
   * @param parentSession optional session id to branch the new session from
   * @returns true unless the CLI reported the change as cancelled
   */
  async newSession(parentSession?: string): Promise<boolean> {
    return this.#changeSession({ type: "new_session", parentSession });
  }

  /**
   * Copies the whole session into a new session file and switches to it.
   *
   * @returns true unless the CLI reported the fork as cancelled
   */
  async forkSession(): Promise<boolean> {
    // A fork copies a settled conversation; omp refuses a busy one anyway.
    if (this.router.isStreaming() || this.transcript.streamingMessage !== undefined) {
      throw new Error(l10n.t("Wait for the running turn to finish before forking."));
    }

    return this.#changeSession({ type: "fork" });
  }

  /**
   * Clears the conversation in place: omp keeps the session, its settings and its transcript file.
   * Only omp's busy refusal is known to leave the conversation untouched; any other failure may
   * come after omp already cleared it, so the conversation on screen is retired as uncertain.
   *
   * @returns how many messages omp dropped
   */
  async clearContext(): Promise<number> {
    // Reject the clear when this connection is no longer usable.
    if (this.isInactive()) {
      throw unavailable();
    }

    // omp refuses a clear while a reply streams; refusing here keeps the composer usable meanwhile.
    if (this.router.isStreaming() || this.transcript.streamingMessage !== undefined) {
      throw new Error(l10n.t("Wait for the running turn to finish before clearing."));
    }

    // Block prompt admission until the emptied conversation is shown.
    const previousState = this.#connectionState;
    this.setConnectionState("changing-session");

    let cleared = false;
    try {
      const { droppedCount } = await this.client.send({ type: "clear_context" });
      if (this.isInactive()) {
        throw unavailable();
      }
      cleared = true;

      // Drop only the conversation's own work; mode toggles and side questions belong to the session.
      this.publisher.discardHeld();
      this.emit({ kind: "composerRestore", value: undefined });
      this.pendingRequests.leaveSession();
      this.transcript.discardStreamingMessage();
      this.transcript.clearModeMarks();
      // omp cancels the background jobs of the conversation it clears.
      this.transcript.forgetJobs();
      this.transcript.historyExpanded = false;
      this.emit({ kind: "streamingMessage", value: undefined });
      this.queue.interrupt();
      this.router.clearStreaming();
      this.emit({ kind: "streaming", value: false });

      // The history is cut at the reset boundary; workers omp cancelled show as the registry reports them.
      await this.commands.refresh();
      await this.rehydrate();
      await this.#restoreSubagents();
      if (this.isInactive()) {
        throw unavailable();
      }

      // Say what was dropped in the empty transcript, as the omp terminal does.
      const notice = this.transcript.appendNotice(
        droppedCount === 1
          ? l10n.t("Context reset — 1 message dropped; session continues.")
          : l10n.t("Context reset — {0} messages dropped; session continues.", droppedCount),
        { kind: "command" },
      );
      this.emit({ kind: "entriesAppended", entries: [notice] });
      this.setConnectionState("ready");

      return droppedCount;
    } catch (error) {
      this.#retireUncertainSession(error, cleared, isProvenRefusal("clear_context", error));
      if (!this.isInactive()) {
        this.setConnectionState(previousState);
      }
      throw error;
    }
  }

  /**
   * Switches to an already-persisted session file and rehydrates its transcript.
   *
   * @param sessionPath path of the persisted session file to switch to
   * @param model an optional model override; omitted to restore the saved model
   * @returns true unless the CLI reported the change as cancelled
   */
  async switchSession(
    sessionPath: string,
    model?: { provider: string; id: string },
  ): Promise<boolean> {
    // Forward both model identifiers when overriding the destination's saved selection.
    return this.#changeSession({
      type: "switch_session",
      sessionPath,
      ...(model ? { provider: model.provider, modelId: model.id } : {}),
    });
  }

  /**
   * Rejects blocking requests while an uncertain connection awaits manual recovery.
   *
   * @param event the frame received from the still-running CLI
   */
  rejectWhileDisconnected(event: OmpEvent): void {
    // Only answer requests when uncertainty, rather than process exit, caused disconnection.
    if (!this.#connectionError || this.isDisposed() || this.#processExit) {
      return;
    }

    switch (event.type) {
      // Cancel known dialogs without making a decision on the user's behalf.
      case "extension_ui_request":
        switch (event.method) {
          case "select":
          case "confirm":
          case "input":
          case "editor":
          case "form":
            this.client.sendResponse({
              type: "extension_ui_response",
              id: event.id,
              cancelled: true,
            });
        }

        return;
      // Fail host requests without executing editor operations on an uncertain session.
      case "host_tool_call":
        this.client.sendResponse({
          type: "host_tool_result",
          id: event.id,
          isError: true,
          result: { content: [{ type: "text", text: this.#connectionError }], isError: true },
        });

        return;
      case "host_uri_request":
        this.client.sendResponse({
          type: "host_uri_result",
          id: event.id,
          error: this.#connectionError,
        });
    }
  }

  /**
   * Changes the CLI session and retires the connection if its displayed
   * conversation is uncertain.
   *
   * @param command the new-session or switch-session request
   * @returns true unless the CLI cancels the session change
   */
  async #changeSession(
    command: Extract<RpcCommand, { type: "new_session" | "switch_session" | "fork" }>,
  ): Promise<boolean> {
    // Reject session changes when this connection is no longer usable.
    if (this.isInactive()) {
      throw unavailable();
    }

    // Block prompt admission until the replacement session is fully prepared.
    // The CLI keeps running, so this is not reported as connection progress.
    const previousState = this.#connectionState;
    this.setConnectionState("changing-session");

    // A fork continues the same conversation, so only the other changes leave its widgets behind.
    const leavingWidgets = command.type === "fork" ? [] : this.router.widgets();

    // Only a proven refusal leaves the original conversation usable.
    let sessionChanged = false;
    try {
      const result = await this.client.send(command);
      if (this.isInactive()) {
        throw unavailable();
      }
      if (result.cancelled) {
        this.setConnectionState(previousState);
        return false;
      }
      sessionChanged = true;
      // The reset sends held updates, so the old widgets must be out of them by then.
      this.router.dropWidgets(leavingWidgets);
      this.#resetLeavingSession();

      // omp cancels the background jobs of a session it leaves; a fork keeps them running.
      if (command.type !== "fork") {
        this.transcript.forgetJobs();
      }
      if (command.type === "new_session") {
        await this.#restoreWorkspaceDirectories();
      }

      // The displayed conversation is usable only after both state and history have arrived.
      await this.commands.refresh();
      await this.rehydrate();
      await this.#loadBtwHistory();
      if (this.isInactive()) {
        throw unavailable();
      }

      this.setConnectionState("ready");
      return true;
    } catch (error) {
      this.#retireUncertainSession(error, sessionChanged, isProvenRefusal(command.type, error));
      if (!this.isInactive()) {
        this.setConnectionState(previousState);
      }
      throw error;
    }
  }

  /**
   * Moves the session's active leaf to an entry in the same session file and
   * restores a selected user message into the composer.
   *
   * @param sessionId the session the entry belongs to
   * @param entryId persisted CLI entry id to move to
   * @returns true unless the CLI reported the move as cancelled
   */
  async navigateTree(sessionId: string, entryId: string): Promise<boolean> {
    // A move needs a live, idle connection and the conversation on screen.
    if (this.isInactive()) {
      throw unavailable();
    }
    if (this.commands.sessionState?.sessionId !== sessionId) {
      return false;
    }
    if (this.router.isStreaming() || this.transcript.streamingMessage !== undefined) {
      throw new Error(l10n.t("Wait for the running turn to finish before branching."));
    }

    // Block prompt admission while the conversation on screen is replaced.
    const previousState = this.#connectionState;
    this.setConnectionState("changing-session");

    let moveRequested = false;
    let moved = false;
    try {
      // Read the target from the CLI rather than trusting the webview's id.
      const { entries } = await this.client.send({ type: "get_entries" });
      if (this.isInactive()) {
        throw unavailable();
      }
      const entry = entries.find((candidate) => isRecord(candidate) && candidate.id === entryId);
      if (!entry) {
        throw new Error(l10n.t("This message is no longer in the session."));
      }
      const draft = messageDraft(entry as unknown as Record<string, unknown>);
      if (this.router.isStreaming() || this.transcript.streamingMessage !== undefined) {
        throw new Error(l10n.t("Wait for the running turn to finish before branching."));
      }

      // Only the mutating command can leave the displayed path uncertain on timeout.
      moveRequested = true;
      const result = await this.client.send({ type: "navigate_tree", entryId });
      if (this.isInactive()) {
        throw unavailable();
      }
      if (result.cancelled) {
        this.setConnectionState(previousState);

        return false;
      }
      moved = true;
      this.closeSubagentView();

      // The new path replaces the transcript; an earlier pending draft no longer applies.
      this.emit({ kind: "composerRestore", value: undefined });
      this.transcript.clearModeMarks();
      this.transcript.historyExpanded = false;

      // An interview of the old path asks nothing on the new one.
      this.router.clearStreaming();

      // omp sends no state for a move, yet context usage and todos follow the new path.
      await this.commands.refresh();
      await this.rehydrate();
      if (this.isInactive()) {
        throw unavailable();
      }

      // A user message returns to the composer once the new path is shown.
      if (draft) {
        this.emit({ kind: "composerRestore", value: { id: randomUUID(), sessionId, ...draft } });
      }
      this.setConnectionState("ready");

      return true;
    } catch (error) {
      // A move omp did not make leaves the displayed path as it was, unless it timed out.
      if (moveRequested) {
        this.#retireUncertainSession(error, moved, true);
      }
      if (!this.isInactive()) {
        this.setConnectionState(previousState);
      }
      throw error;
    }
  }

  /**
   * Restores editor roots dropped by the CLI's new-session reset.
   *
   * @returns resolves after every additional root is confirmed by the CLI
   */
  async #restoreWorkspaceDirectories(): Promise<void> {
    const cwd = resolve(this.workspace.workingFolder);
    for (const folder of this.workspace.all()) {
      const directory = resolve(folder);
      if (directory === cwd) {
        continue;
      }
      if (this.isInactive()) {
        throw unavailable();
      }

      // Native slash-command failures still return successful RPC responses.
      // Check the CLI's confirmation instead of treating acknowledgement as success.
      let restored = false;
      const subscription = this.client.onEvent((event) => {
        if (
          event.type === "command_output" &&
          (event.text.startsWith(`Added ${directory}.`) ||
            event.text === `Already in the workspace: ${directory}`)
        ) {
          restored = true;
        }
      });
      try {
        const result = await this.client.send({ type: "prompt", message: `/add-dir ${directory}` });
        if (result?.agentInvoked !== false || !restored) {
          throw new Error(`Could not restore workspace folder: ${directory}`);
        }
      } finally {
        subscription.dispose();
      }
    }
  }

  /**
   * Retires work and mode state owned by the session being replaced.
   */
  #resetLeavingSession(): void {
    // Drop ongoing conversation work before publishing the stopped state.
    this.publisher.discardHeld();
    this.emit({ kind: "composerRestore", value: undefined });
    this.pendingRequests.leaveSession();
    this.transcript.discardStreamingMessage();
    this.transcript.clearModeMarks();
    this.transcript.historyExpanded = false;
    this.emit({ kind: "streamingMessage", value: undefined });
    this.queue.interrupt();
    this.router.clearStreaming();
    this.emit({ kind: "streaming", value: false });

    // Mode state, workers and the subagent view never carry across a session boundary.
    this.commands.clearToggles();
    this.subagents.replace([]);
    this.closeSubagentView();

    // Side questions belong to the session they were asked in.
    this.#btwGeneration++;
    this.btw.reset();
  }

  /**
   * Loads the side questions omp saved for the current session. A session that was left
   * while the read ran gets none of them, and a failed read leaves the session usable.
   *
   * @returns resolves once the topics are loaded or the read was dropped
   */
  async #loadBtwHistory(): Promise<void> {
    // A connection that is gone has nothing to read.
    if (this.isInactive()) {
      return;
    }
    const generation = this.#btwGeneration;
    try {
      const { records } = await this.client.send({ type: "get_btw_history" });
      if (!this.isInactive() && generation === this.#btwGeneration) {
        // History skips the live frame checks, so a malformed record is dropped here.
        const valid = records.filter(isBtwRecord);
        if (valid.length < records.length) {
          this.logger.warn(
            `Dropped ${records.length - valid.length} malformed side-question history record(s).`,
          );
        }
        this.btw.load(valid);
      }
    } catch (error) {
      this.logger.warn(`Could not load side-question history: ${errorMessage(error)}`);
    }
  }

  /**
   * Marks the conversation uncertain when a session change cannot be trusted.
   *
   * @param error the failure encountered during the session change
   * @param sessionChanged whether the CLI accepted the change
   * @param refused whether the CLI proved it refused the change before touching the session
   */
  #retireUncertainSession(error: unknown, sessionChanged: boolean, refused: boolean): void {
    // A proven refusal before any change leaves the existing session usable.
    const timedOut = error instanceof RpcCommandError && error.code === "request_timeout";
    if (this.isInactive() || (!timedOut && !sessionChanged && refused)) {
      return;
    }

    // Name what is uncertain: a change that may still finish, a loaded change, or an unexplained failure.
    if (timedOut) {
      this.#connectionError =
        "The session change timed out. The CLI may have changed sessions. Restart omp to reconnect.";
    } else if (sessionChanged) {
      this.#connectionError =
        "The session changed, but its conversation could not be loaded. Restart omp to reconnect.";
    } else {
      this.#connectionError =
        "omp could not finish the session change, so the conversation shown may be out of date. Restart omp to reconnect.";
    }
    this.#interrupt("Interrupted because the active omp session is uncertain.");
  }

  /**
   * Reconciles restored workers with the CLI process's live registry.
   *
   * @returns resolves after the registry is reconciled
   */
  async #restoreSubagents(): Promise<void> {
    // Ignore registry responses received after the connection is retired.
    const { subagents } = await this.client.send({ type: "get_subagents" });
    if (this.isInactive()) {
      return;
    }

    // Only payloads complete enough to render enter the registry.
    const snapshots: SubagentSnapshot[] = [];
    for (const subagent of subagents) {
      const status = isRecord(subagent) ? subagent.status : undefined;
      const snapshot = subagentSnapshotFromPayload(subagent, status);
      if (snapshot) {
        snapshots.push(snapshot);
      }
    }

    // The live registry is authoritative for unfinished workers restored from history.
    this.subagents.reconcile(snapshots);
  }

  /**
   * Retires work that cannot continue while keeping the conversation available.
   *
   * @param reason the interruption explanation attached to unfinished output
   */
  #interrupt(reason: string): void {
    // Prevent further live work while retaining the conversation.
    this.#connectionState = "dead";

    // Discard stale token/tool previews before publishing their interrupted replacements.
    this.publisher.discardHeld();
    const entries = this.transcript.interrupt(reason);
    this.emit({ kind: "streamingMessage", value: undefined });
    this.emit({ kind: "activeTools", value: [] });
    this.btw.interrupt();
    if (entries.length > 0) {
      this.emit({ kind: "entriesAppended", entries });
    }

    // Background jobs end with the process that ran them.
    for (const entry of this.transcript.loseJobs()) {
      this.emit({ kind: "entryReplaced", entry });
    }

    // Cancel held dialogs only while the CLI is live; never replay local prompts.
    if (this.#connectionError) {
      this.pendingRequests.leaveSession();
    } else {
      this.pendingRequests.discard();
    }
    this.queue.interrupt();

    // Preserve the session identity while removing every source of ongoing work.
    this.router.interrupt();
    this.emit({ kind: "streaming", value: false });
    this.commands.markInterrupted();
    this.subagents.reconcile([]);
    this.setConnectionState("dead");
  }
}

/**
 * Tells whether omp refused a session command before touching the session. omp can fail after it
 * already reset the conversation, so any other failure leaves the conversation on screen uncertain.
 *
 * @param command the session command omp answered
 * @param error the failure the command reported
 * @returns true for a busy refusal, or a switch refused for its model
 */
function isProvenRefusal(command: RpcCommand["type"], error: unknown): boolean {
  // Only replies from omp itself can prove a refusal.
  if (!(error instanceof RpcCommandError)) {
    return false;
  }

  // omp codes busy refusals, and a switch refused for its model leaves the current session active.
  return (
    error.code === "session_busy" ||
    (command === "switch_session" &&
      (SESSION_MODEL_UNAVAILABLE_RE.test(error.message) ||
        REQUESTED_MODEL_NOT_FOUND_RE.test(error.message)))
  );
}

/**
 * The error thrown when a session command races an unusable connection.
 *
 * @returns the transport error the caller should see
 */
function unavailable(): RpcCommandError {
  return new RpcCommandError("transport_dead", "omp connection is unavailable; restart omp");
}
