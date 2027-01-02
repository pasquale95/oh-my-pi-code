// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { randomUUID } from "node:crypto";
import type { EditorHostPort } from "../ports/editor";
import type { HostToolHandlerPort, HostUriHandlerPort } from "../ports/host-bridge";
import type { LoggerPort } from "../ports/platform";
import type { NotifierPort } from "../ports/ui";
import type { WorkspacePort } from "../ports/workspace";
import { isCommandPrompt, splitInject } from "../protocol/btw-inject";
import { errorMessage } from "../protocol/errors";
import { liveGoal } from "../protocol/goal";
import type { ComposerRestore, HostDelta, HostSnapshot } from "../protocol/host-state";
import { isRecord } from "../protocol/json";
import { modelPresetsOf } from "../protocol/model-presets";
import type { Disposable } from "../protocol/omp";
import type { ThinkingLevelSetting } from "../protocol/thinking";
import type {
  ConversationIntent,
  ConversationMessage,
  ModelSummary,
  SessionStatsSummary,
  SessionTree,
} from "../protocol/webview-messages";
import { OmpClient, type ResponseDataFor } from "../rpc/client";
import type { ApprovalRouter } from "./approval-router";
import { BtwStore } from "./btw-store";
import { DictationStore } from "./dictation-store";
import { PendingRequests } from "./pending-requests";
import { PromptQueue } from "./prompt-queue";
import { SessionCommands } from "./session-commands";
import { SessionEventRouter } from "./session-event-router";
import { SessionLifecycle } from "./session-lifecycle";
import { buildSessionTree } from "./session-tree";
import type { SettingsRegistry } from "./settings-registry-runtime";
import { StatePublisher } from "./state-publisher";
import { SubagentStore } from "./subagent-store";
import { SubagentViewer } from "./subagent-viewer";
import { TranscriptHydrator } from "./transcript-hydrator";
import { TranscriptStore } from "./transcript-store";

/**
 * Narrows one catalog model to the protocol's ModelSummary — everything
 * the model popover and hover card render, nothing of the catalog's
 * provider-routing internals.
 *
 * @param model the catalog model to narrow
 * @param row what omp's own picker says about the model, if anything
 * @returns the protocol model summary
 */
function toModelSummary(
  model: {
    id: string;
    name: string;
    provider: string;
    contextWindow: number | null;
    reasoning: boolean;
    cost: { input: number; output: number };
  },
  row: ResponseDataFor<"get_model_picker">["rows"][number] | undefined,
): ModelSummary {
  return {
    id: model.id,
    name: model.name,
    provider: model.provider,
    contextWindow: model.contextWindow,
    reasoning: model.reasoning,
    cost: { input: model.cost.input, output: model.cost.output },
    thinkingLevels: row?.thinking,
    thinkingLevel: row?.thinkingLevel,
    roles: row?.roles,
  };
}

/**
 * Narrows the RPC SessionStats to the protocol's SessionStatsSummary —
 * only what the context stats popup renders.
 *
 * @param stats the RPC session statistics
 * @returns the protocol session statistics summary
 */
function toSessionStatsSummary(stats: {
  userMessages: number;
  assistantMessages: number;
  toolCalls: number;
  totalMessages: number;
  tokens: {
    input: number;
    output: number;
    reasoning: number;
    cacheRead: number;
    cacheWrite: number;
    total: number;
  };
  cost: number;
  aiu?: { nano: number; unknownCalls: number };
  tokensMissingCalls?: number;
}): SessionStatsSummary {
  return {
    userMessages: stats.userMessages,
    assistantMessages: stats.assistantMessages,
    toolCalls: stats.toolCalls,
    totalMessages: stats.totalMessages,
    tokens: { ...stats.tokens },
    cost: stats.cost,
    // Only providers that bill in AI credits report them.
    ...(stats.aiu ? { aiu: { nano: stats.aiu.nano, unknownCalls: stats.aiu.unknownCalls } } : {}),
    // Only sessions where some provider call reported no token counts carry the count.
    ...(stats.tokensMissingCalls ? { tokensMissingCalls: stats.tokensMissingCalls } : {}),
  };
}

/**
 * Owns RpcSessionState, availableCommands, and the transcript; emits a full
 * snapshot on webview (re)attach then incremental deltas. This is the
 * single source of truth for all session state — no editor, no child
 * process, no React; every test constructs it with fakes.
 */
export class SessionController implements Disposable {
  #lifecycle: SessionLifecycle;
  #subagents: SubagentStore;
  #btw: BtwStore;
  #dictation: DictationStore;
  #viewer: SubagentViewer;
  #pendingRequests: PendingRequests;
  #hydrator: TranscriptHydrator;
  #queue: PromptQueue;
  #router: SessionEventRouter;
  #commands: SessionCommands;
  #publisher = new StatePublisher();
  // GitHub issue scans still loading pages, by request id.
  readonly #issueScans = new Map<string, AbortController>();
  #eventSubscription: Disposable;
  #exitSubscription: Disposable;
  #activeFile: string | undefined;
  #isActiveTabAttachable: boolean;
  #activeFileSubscription: Disposable | undefined;
  #composerRestore: ComposerRestore | undefined;
  #disposed = false;
  #historyStale: symbol | undefined;
  #historyVersion = 0;
  #rebuildingHistory = false;
  #awaitingCompactionRetry = false;
  // When the pending compaction began; notices omp raised since then survive the rebuild.
  #compactionStartedAt: number | undefined;

  /**
   * Wires the collaborator ports and subscribes to the client's event stream.
   *
   * @param client the RPC client to the CLI process
   * @param transcript the transcript store this controller mirrors
   * @param approvals routes approval-shaped requests to their tools
   * @param settings the extension settings registry
   * @param editor opens files and finds mention candidates
   * @param workspace exposes the working folder and every open folder
   * @param hostTools handles host_tool_call invocations
   * @param hostUris handles vscode:// read/write requests
   * @param notifier shows user notifications
   * @param logger the output-channel logger
   */
  constructor(
    private readonly client: OmpClient,
    private readonly transcript: TranscriptStore,
    approvals: ApprovalRouter,
    private readonly settings: SettingsRegistry,
    private readonly editor: EditorHostPort,
    private readonly workspace: WorkspacePort,
    hostTools: HostToolHandlerPort,
    hostUris: HostUriHandlerPort,
    private readonly notifier: NotifierPort,
    private readonly logger: LoggerPort,
  ) {
    const activeFile = editor.activeFile();
    this.#activeFile = activeFile ? workspace.resolve(activeFile) : undefined;
    this.#isActiveTabAttachable = editor.isActiveTabAttachable();
    this.#activeFileSubscription = editor.onActiveFileChanged((path, isActiveTabAttachable) => {
      this.#activeFile = path ? workspace.resolve(path) : undefined;
      this.#isActiveTabAttachable = isActiveTabAttachable;
      this.#emit({ kind: "activeFile", value: path, isActiveTabAttachable });
    });
    this.#exitSubscription = client.onExit((info) => this.#lifecycle.handleExit(info));
    this.#pendingRequests = new PendingRequests(
      approvals,
      (response) => client.sendResponse(response),
      (delta) => this.#emit(delta),
      (message) => logger.warn(message),
    );
    this.#hydrator = new TranscriptHydrator(
      client,
      transcript,
      () => this.#lifecycle.isInactive(),
      (delta) => this.#emit(delta),
      (messages) => this.#subagents.restoreHistory(messages),
      () => this.settings.get("transcriptCollapseCompacted"),
    );
    this.#commands = new SessionCommands(
      client,
      () => this.#lifecycle.isInactive(),
      (delta) => this.#emit(delta),
      async () => this.#rehydrateAfterMaintenance(),
    );
    this.#subagents = new SubagentStore((delta) => this.#emit(delta));
    this.#btw = new BtwStore((delta) => this.#emit(delta), logger);
    this.#dictation = new DictationStore(
      async (command, timeoutMs) => client.send(command, { timeoutMs }),
      (delta) => this.#emit(delta),
      notifier,
      logger,
    );
    this.#viewer = new SubagentViewer(
      client,
      this.#subagents,
      () => this.#commands.sessionState?.sessionFile,
      () => this.#lifecycle.isInactive(),
      () => this.#lifecycle.connectionState === "changing-session",
      () => this.#disposed,
      notifier,
      (delta) => this.#emit(delta),
      logger,
    );
    this.#queue = new PromptQueue(
      async (command) => client.send(command),
      () => this.#lifecycle.connectionState === "ready",
      () => this.#router.isStreaming() || this.transcript.streamingMessage !== undefined,
      () => this.#lifecycle.isInactive(),
      async () => this.abort(),
      (delta) => this.#emit(delta),
      (message) => this.#emitOutbound(message),
      () => this.#commands.availableCommands,
      async () => {
        await client.send({ type: "resume" });
      },
      () => {
        // While an interview asks questions, omp takes a letter or a digit as the answer.
        const shortcuts = this.#commands.sessionState?.continueShortcuts ?? [];

        return this.#router.isInterviewing()
          ? shortcuts.filter((shortcut) => !/[\p{L}\p{N}]/u.test(shortcut))
          : shortcuts;
      },
      async () => (await client.send({ type: "get_state" })).isSettled,
      () => this.#commands.loopState,
      () => liveGoal(this.#commands.sessionState?.goal)?.status === "active",
    );
    this.#router = new SessionEventRouter(
      client,
      transcript,
      this.#queue,
      this.#commands,
      this.#subagents,
      this.#btw,
      this.#pendingRequests,
      hostTools,
      hostUris,
      () => this.#lifecycle.isInactive(),
      (event) => this.#lifecycle.rejectWhileDisconnected(event),
      (delta) => this.#emit(delta),
      logger,
      notifier,
      (active, committed, willRetry) => this.#handleCompaction(active, committed, willRetry),
      () => {
        this.#awaitingCompactionRetry = false;
        void this.#rebuildStaleHistory();
      },
    );
    this.#lifecycle = new SessionLifecycle(
      client,
      hostTools,
      hostUris,
      transcript,
      this.#publisher,
      this.#queue,
      this.#router,
      this.#commands,
      this.#subagents,
      this.#btw,
      this.#pendingRequests,
      async () => this.#rehydrateTranscript(),
      () => this.#disposed,
      () => this.#viewer.leave(),
      (delta) => this.#emit(delta),
      workspace,
      logger,
    );
    this.#eventSubscription = client.onEvent((event) => {
      // Even a turn that finishes during a history read makes that read stale.
      if (event.type === "agent_start") {
        this.#historyVersion++;
      }
      this.#router.handle(event);
      this.#viewer.handle(event);
      this.#dictation.handle(event);
    });
  }

  /**
   * Fetches get_state, rehydrates the transcript, and registers host services.
   * Call once the handshake has completed.
   *
   * @returns resolves once the connection is ready
   */
  async connect(): Promise<void> {
    return this.#lifecycle.connect();
  }

  /**
   * Fetches the full message history and seeds the transcript store with it.
   *
   * @returns resolves once the transcript is seeded
   */
  async #rehydrateTranscript(): Promise<void> {
    // Full session loads supersede any deferred maintenance from the previous conversation.
    this.#historyVersion++;
    this.#historyStale = undefined;
    this.#awaitingCompactionRetry = false;
    this.#compactionStartedAt = undefined;
    this.#queue.resetEchoes();
    await this.#hydrator.rehydrate();
  }

  /**
   * Rebuilds the transcript after a compaction or handoff. What the reader
   * expanded belonged to the previous compaction, so the new one starts collapsed.
   *
   * @returns resolves once the transcript is seeded
   */
  async #rehydrateAfterMaintenance(): Promise<void> {
    // Rebuild collapsed and keep the notices omp raised during this maintenance.
    if (
      await this.#hydrator.rehydrate({
        expanded: false,
        keepNoticesSince: this.#compactionStartedAt,
      })
    ) {
      this.#compactionStartedAt = undefined;
    }
    this.#queue.resetEchoes();
  }

  /**
   * Settles live session work before its connection is replaced.
   */
  prepareRestart(): void {
    this.#lifecycle.prepareRestart();
  }

  /**
   * Reports whether a submitted prompt still awaits omp's admission or its user row.
   *
   * @returns true while a prompt is on its way into the conversation
   */
  hasPendingPrompt(): boolean {
    return this.#queue.hasPendingEchoes();
  }

  /**
   * Publishes one state delta through the shared publisher.
   *
   * @param delta changed session state
   */
  #emit(delta: HostDelta): void {
    // A restored draft is host-owned until the composer confirms it; its delta is what lets a reload recover it.
    if (delta.kind === "composerRestore") {
      this.#composerRestore = delta.value;
    }
    this.#publisher.emit(delta);

    // An open subagent belongs to the session on screen, so losing the connection closes it, and a
    // capture omp can no longer end unlocks the draft.
    if (delta.kind === "connectionState" && delta.value === "dead") {
      void this.#viewer.reset();
      this.#dictation.reset();
    }

    // A side-question popup belongs to the main conversation on screen, so a session change or a
    // subagent view closes it.
    if (delta.kind === "conversationRevision" || (delta.kind === "subagentView" && delta.value)) {
      this.#btw.setOpenTopic(undefined);
    }

    // A dictation belongs to the conversation it started in, so its text never fills the next one.
    if (delta.kind === "conversationRevision") {
      this.#dictation.clear();
    }
  }

  /**
   * Full state for a (re)attaching webview. Never partial: a webview that
   * reloads must be able to rebuild its entire view from one snapshot.
   *
   * @returns the full session snapshot
   */
  snapshot(): HostSnapshot {
    const statusLine = this.#router.statusLine();
    const widgets = this.#router.widgets();
    const advisorWait = this.#router.advisorWait();
    const subagentView = this.#viewer.snapshot();
    const btwOpenTopicId = this.#btw.openTopicId();
    const dictation = this.#dictation.snapshot();

    return {
      connectionState: this.#lifecycle.connectionState,
      processExit: this.#lifecycle.processExit,
      connectionError: this.#lifecycle.connectionError,
      sessionState: this.#commands.sessionState,
      entries: this.transcript.entries,
      branchableEntryIds: [...this.transcript.branchableEntryIds],
      streamingMessage: this.transcript.streamingMessage,
      activeTools: Array.from(this.transcript.activeTools.values()),
      subagents: this.#subagents.snapshot(),
      btwTopics: this.#btw.snapshot(),
      ...(btwOpenTopicId === undefined ? {} : { btwOpenTopicId }),
      ...(this.transcript.skills.size > 0 ? { skills: [...this.transcript.skills.keys()] } : {}),
      ...(statusLine.length > 0 ? { statusLine } : {}),
      ...(widgets.length > 0 ? { widgets } : {}),
      ...(advisorWait ? { advisorWait } : {}),
      pendingApprovals: this.#pendingRequests.snapshot().approvals,
      pendingAsk: this.#pendingRequests.snapshot().ask,
      pendingQueue: this.#queue.snapshot(),
      // Either signal means a turn is in flight: agent_start may arrive
      // before the first message, and a message may stream without a
      // fresh agent_start (steering). A webview reloaded mid-turn must
      // see the Stop button, not Send.
      isStreaming: this.#router.isStreaming() || this.transcript.streamingMessage !== undefined,
      pendingGenericRequests: this.#pendingRequests.snapshot().generic,
      availableCommands: [...this.#commands.availableCommands],
      activeFile: this.#activeFile ? this.workspace.reference(this.#activeFile) : undefined,
      isActiveTabAttachable: this.#isActiveTabAttachable,
      workingFolder: this.workspace.workingFolder,
      workspaceFolders: this.workspace.all(),
      activeModeToggles: [...this.#commands.activeModeToggles],
      unavailableModeToggles: [...this.#commands.unavailableModeToggles],
      ...(this.#composerRestore ? { composerRestore: this.#composerRestore } : {}),
      ...(dictation ? { dictation } : {}),
      ...(this.transcript.earlierHistory ? { earlierHistory: this.transcript.earlierHistory } : {}),
      ...(subagentView ? { subagentView } : {}),
      conversationRevision: this.#viewer.revision,
    };
  }

  /**
   * Subscribes a listener to snapshot deltas.
   *
   * @param listener called with every state delta
   * @returns a disposable that unsubscribes the listener
   */
  onDelta(listener: (delta: HostDelta) => void): Disposable {
    return this.#publisher.onDelta(listener);
  }

  /**
   * For ConversationMessage variants that are a direct reply to one webview
   * request rather than a change in session state — currently just
   * mentionResults. Kept separate from onDelta because a delta implies
   * "the snapshot changed"; a mention-search result does not.
   *
   * @param listener called with every outbound ConversationMessage
   * @returns a disposable that unsubscribes the listener
   */
  onOutboundMessage(listener: (message: ConversationMessage) => void): Disposable {
    return this.#publisher.onOutbound(listener);
  }

  /**
   * Starts a new session, optionally branched from a parent, and reloads its transcript.
   *
   * Host tools and URI schemes persist for the RPC process and need no
   * registration after a session change. Cancellation returns false
   * rather than throwing because backing out is not a failure.
   *
   * @param parentSession optional session id to branch the new session from
   * @returns true unless the CLI reported the change as cancelled
   */
  async newSession(parentSession?: string): Promise<boolean> {
    return this.#lifecycle.newSession(parentSession);
  }

  /**
   * Switches to an already-persisted session file (from SessionRegistry's
   * listing) and rehydrates the transcript for it.
   *
   * @param sessionPath path of the persisted session file to switch to
   * @param model an optional model override; omitted to restore the saved model
   * @returns true unless the CLI reported the change as cancelled
   */
  async switchSession(
    sessionPath: string,
    model?: { provider: string; id: string },
  ): Promise<boolean> {
    return this.#lifecycle.switchSession(sessionPath, model);
  }

  /**
   * Copies the whole session into a new session file and switches to it.
   *
   * @returns true unless the CLI reported the fork as cancelled
   */
  async forkSession(): Promise<boolean> {
    return this.#lifecycle.forkSession();
  }

  /**
   * Clears the conversation and keeps the session.
   *
   * @returns how many messages omp dropped
   */
  async clearContext(): Promise<number> {
    return this.#lifecycle.clearContext();
  }

  /**
   * Moves the active leaf to an entry of the current session and restores a
   * selected user message into the composer.
   *
   * @param sessionId the session the entry belongs to
   * @param entryId CLI entry id taken from a session tree request
   * @returns true unless the CLI reported the move as cancelled
   * @throws Error while a dictation runs, because omp keeps its microphone open across this move
   */
  async navigateTree(sessionId: string, entryId: string): Promise<boolean> {
    // omp stops dictation for session switches but not for a move in the tree.
    if (this.#dictation.isLive()) {
      throw new Error(l10n.t("Stop dictation before moving to another message."));
    }

    return this.#lifecycle.navigateTree(sessionId, entryId);
  }

  /**
   * Projects the session's entries into the tree the pickers render.
   *
   * @returns the user-message tree of the active session
   */
  async sessionTree(): Promise<SessionTree> {
    // A tree belongs to one live session.
    const sessionId = this.#commands.sessionState?.sessionId;
    if (!sessionId) {
      throw new Error(l10n.t("No active omp session yet."));
    }
    const { entries, leafId } = await this.client.send({ type: "get_entries" });

    return buildSessionTree(sessionId, entries, leafId);
  }

  /**
   * Rewinds the conversation in place to an earlier user message, restoring
   * the selected message into the composer.
   *
   * @param sessionId the session the selected message belongs to
   * @param displayId display id of the selected user message
   * @returns true unless the CLI reported the change as cancelled
   */
  async rewindToMessage(sessionId: string, displayId: string): Promise<boolean> {
    // Ignore stale session actions before resolving their display identity.
    if (this.#commands.sessionState?.sessionId !== sessionId) {
      return false;
    }
    const cliEntryId = this.transcript.persistedUserId(displayId);
    if (!cliEntryId) {
      throw new Error(l10n.t("This message can no longer be branched from."));
    }

    // Only the host translates the selected row into an RPC branch target.
    return this.navigateTree(sessionId, cliEntryId);
  }

  /**
   * Aborts the in-flight agent turn, if any — the same RPC call the
   * composer's Esc key and the webview's abort intent already trigger,
   * exposed directly so the omp.abort command doesn't need a synthetic
   * ConversationIntent round-trip through a webview that might not even be
   * attached.
   *
   * @returns resolves once the abort command has been sent
   */
  async abort(): Promise<void> {
    // Retire pending questions and approvals before the CLI settles the cancelled turn.
    // omp has no abort signal on its approval prompt and waits for an answer, so a
    // cancelled reply (a denial) lets the stopped call finish, including approvals
    // that arrive while the abort is still settling.
    this.#pendingRequests.cancelAsk();
    await this.#pendingRequests.cancelApprovalsDuring(async () => {
      await this.client.send({ type: "abort" });
    });
  }

  /**
   * Renames the session through omp's own `/rename` slash command — the
   * single path over which RPC mode actually reports a title change
   * (builtin-lifecycle invokes notifyTitleChanged, which arrives here as
   * a session_info_update frame and updates the header live).
   *
   * @param title the new conversation title
   * @returns resolves once the command has been dispatched
   */
  async renameSession(title: string): Promise<void> {
    await this.#queue.sendPrompt({
      id: randomUUID(),
      type: "prompt",
      message: `/rename ${title}`,
    });
  }

  /**
   * Manually compacts the transcript. omp's compaction events show the busy
   * state and reload the history; a failure shows as an error in the chat.
   *
   * @param customInstructions optional instructions to guide the compaction
   * @returns the compact command's result
   */
  async compact(customInstructions?: string): Promise<ResponseDataFor<"compact">> {
    try {
      return await this.#commands.compact(customInstructions);
    } catch (error) {
      this.#showFailure(l10n.t("Compaction failed"), error);
      throw error;
    }
  }

  /**
   * Hands the conversation off in place and rehydrates the resulting history.
   * A failure shows as an error in the chat.
   *
   * @param customInstructions optional focus for the handoff document, or `--local` to save a
   *   brief without calling a model
   * @returns the saved document's path, or null when omp cancelled the handoff
   */
  async handoff(customInstructions?: string): Promise<ResponseDataFor<"handoff">> {
    try {
      // `--local` is omp's own argument for a brief saved without a model.
      if (customInstructions?.trim() === "--local") {
        const result = await this.#commands.saveLocalHandoff();
        this.#showNotice(
          result?.savedPath
            ? l10n.t("Handoff brief saved to {0}", result.savedPath)
            : l10n.t("No recorded task to hand off."),
        );

        return result;
      }

      return await this.#commands.handoff(customInstructions);
    } catch (error) {
      this.#showFailure(l10n.t("Handoff failed"), error);
      throw error;
    }
  }

  /**
   * Appends a command notice to the transcript and publishes it.
   *
   * @param text the notice to show
   */
  #showNotice(text: string): void {
    // A closed or exited connection publishes nothing more.
    if (this.#lifecycle.isInactive()) {
      return;
    }
    const entry = this.transcript.appendNotice(text, { kind: "command" });
    this.#emit({ kind: "entriesAppended", entries: [entry] });
  }

  /**
   * Appends an error notice for a failed maintenance command, unless the
   * connection is already gone and reports its own end.
   *
   * @param label what failed, shown before the reason
   * @param error the failure the command rejected with
   */
  #showFailure(label: string, error: unknown): void {
    // A closed or exited connection already explains why the command stopped.
    if (this.#lifecycle.isInactive()) {
      return;
    }
    const entry = this.transcript.appendNotice(`${label}: ${errorMessage(error)}`, {
      kind: "error",
    });
    this.#emit({ kind: "entriesAppended", entries: [entry] });
  }

  /**
   * Shows or hides the history that a compaction or handoff replaced. Ignored
   * while a turn or a compaction is running, and dropped when one starts before the
   * history arrives, because rebuilding the transcript would drop the live reply.
   *
   * @param expanded whether the earlier history is shown
   * @returns resolves once the transcript is rebuilt, or at once when ignored
   */
  async setHistoryExpanded(expanded: boolean): Promise<void> {
    if (!this.#canRebuildTranscript()) {
      return;
    }

    // The reply is stale when a turn or a message arrived while it was in flight; the view then stays as it is.
    await this.#rebuildHistory(expanded);
  }

  /**
   * Rebuilds only when no turn, compaction or session change has overtaken the read.
   *
   * @param expanded whether earlier messages should be shown
   * @returns whether the history was applied
   */
  async #rebuildHistory(expanded: boolean): Promise<boolean> {
    // Capture both conversation identity and live changes before asking for saved history.
    const version = this.#historyVersion;
    const sessionId = this.#commands.sessionState?.sessionId;
    const entryCount = this.transcript.entries.length;
    const applied = await this.#hydrator.rehydrate({
      expanded,
      keepNoticesSince: this.#compactionStartedAt,
      shouldApply: () =>
        this.#canRebuildTranscript() &&
        this.#historyVersion === version &&
        this.#commands.sessionState?.sessionId === sessionId &&
        this.transcript.entries.length === entryCount,
    });
    if (applied) {
      this.#historyVersion++;
      this.#compactionStartedAt = undefined;
      this.#queue.resetEchoes();
    }

    return applied;
  }

  /**
   * Applies compaction state from omp's automatic or manual compaction events
   * without replacing a live or retried reply.
   *
   * @param active whether a compaction is running
   * @param committed whether omp saved a compaction entry
   * @param willRetry whether omp will resume the failed turn
   */
  #handleCompaction(active: boolean, committed: boolean, willRetry: boolean): void {
    // Starting maintenance invalidates reads of the previous window even if its size is unchanged.
    if (active) {
      this.#historyVersion++;
      this.#compactionStartedAt ??= Date.now();
    }
    const state = this.#commands.sessionState;
    if (state) {
      this.#commands.apply({ ...state, isCompacting: active });
    }
    if (!active) {
      this.#awaitingCompactionRetry = willRetry;
      if (committed) {
        this.#historyStale = Symbol();
      }
      void this.#rebuildStaleHistory();
    }
  }

  /**
   * Keeps committed history pending until one safe, single-flight replacement succeeds.
   *
   * @returns resolves after the safe rebuild or after work must wait for another idle point
   */
  async #rebuildStaleHistory(): Promise<void> {
    if (this.#rebuildingHistory) {
      return;
    }
    this.#rebuildingHistory = true;
    try {
      // An idle boundary can arrive before an older read settles; retry without losing that signal.
      while (this.#historyStale && this.#canRebuildTranscript()) {
        const stale = this.#historyStale;
        if ((await this.#rebuildHistory(false)) && this.#historyStale === stale) {
          this.#historyStale = undefined;
        }
      }
    } catch {
      // Retain the stale marker for a later idle point without logging session contents.
      this.logger.warn("Could not rebuild the transcript after a compaction.");
    } finally {
      this.#rebuildingHistory = false;
    }
  }

  /**
   * Reports whether the transcript can be rebuilt without losing live work.
   *
   * @returns false while disconnected, mid-turn, compacting or changing session
   */
  #canRebuildTranscript(): boolean {
    return (
      !this.#lifecycle.isInactive() &&
      this.#lifecycle.connectionState === "ready" &&
      !this.snapshot().isStreaming &&
      !this.#commands.sessionState?.isCompacting &&
      !this.#awaitingCompactionRetry
    );
  }

  /**
   * Returns the model catalog.
   *
   * @returns the available models
   */
  async getAvailableModels(): Promise<ResponseDataFor<"get_available_models">["models"]> {
    return this.#commands.getAvailableModels();
  }

  /**
   * Sets the model for the current session.
   *
   * @param provider the provider id
   * @param modelId the model id within that provider
   * @param thinkingLevel the level to use with the model; omp keeps the session's one without it
   * @returns resolves once the state has been refreshed
   */
  async setModel(
    provider: string,
    modelId: string,
    thinkingLevel?: ThinkingLevelSetting,
  ): Promise<void> {
    return this.#commands.setModel(provider, modelId, thinkingLevel);
  }

  /**
   * Cycles the model forward.
   *
   * @returns the new model, or null when there is nothing to cycle to
   */
  async cycleModel(): Promise<ResponseDataFor<"cycle_model">> {
    return this.#commands.cycleModel();
  }

  /**
   * Sets the thinking level.
   *
   * @param level the thinking level to set
   * @returns resolves once the state has been refreshed
   */
  async setThinkingLevel(level: ThinkingLevelSetting): Promise<void> {
    return this.#commands.setThinkingLevel(level);
  }

  /**
   * Cycles the thinking level.
   *
   * @returns the new level, or null when the model has no reasoning support
   */
  async cycleThinkingLevel(): Promise<{ level: ThinkingLevelSetting } | null> {
    return this.#commands.cycleThinkingLevel();
  }

  /**
   * Applies a webview intent — the write half of this controller: everything the webview
   * can ask the session to do (prompt, answer approvals/asks/generic requests, open
   * files, search mentions).
   *
   * @param intent the intent the webview sent
   * @returns resolves once the intent has been dispatched
   */
  async handleIntent(intent: ConversationIntent): Promise<void> {
    switch (intent.kind) {
      // Prompts: submit, withdraw, or promote a queued follow-up.
      case "prompt":
        await this.#queue.submit(intent);

        return;
      case "removeQueuedPrompt":
        this.#queue.remove(intent.id);

        return;
      case "steerQueuedPrompt":
        await this.#queue.steer(intent.id, intent.echoId);

        return;
      // Session and turn control.
      case "renameSession":
        await this.renameSession(intent.title);

        return;
      case "rewindToMessage":
        await this.rewindToMessage(intent.sessionId, intent.displayId);

        return;
      case "setHistoryExpanded":
        await this.setHistoryExpanded(intent.expanded);

        return;
      case "composerRestoreApplied":
        // Only the composer that received this exact draft may retire it.
        if (
          this.#composerRestore?.id === intent.id &&
          this.#composerRestore.sessionId === intent.sessionId
        ) {
          this.#emit({ kind: "composerRestore", value: undefined });
        }

        return;
      case "abort":
        // A stop pressed in a view that is no longer open is never sent to another agent.
        if (!this.#viewer.isShowing(intent.path)) {
          this.notifier.warn(l10n.t("Stop not sent: the open conversation changed."));

          return;
        }
        await this.abort();

        return;
      case "setPaused":
        // omp's event brings the new state. A resume must work in any connection state.
        await this.client.send({ type: "set_paused", paused: intent.paused === true });

        return;
      // Subagent view: what is shown, and messages or a stop for the subagent on screen.
      case "openSubagent":
        await this.#viewer.open(intent.id, intent.path, intent.revision);

        return;
      case "closeSubagent":
        await this.#viewer.close(intent.all === true, intent.path, intent.revision);

        return;
      case "steerSubagent":
        await this.#viewer.steer(intent.text, intent.path);

        return;
      case "cancelSubagent":
        await this.#viewer.cancel(intent.path);

        return;
      // Side questions run beside the main session and never touch its turn or abort.
      case "btw":
        await this.#askSideQuestion(intent.requestId, intent.question, intent.recordId, {
          sessionId: intent.sessionId,
          revision: intent.revision,
        });

        return;
      case "sendBtwPrompt":
        await this.#sendSideQuestionPrompt(intent.recordId, intent.turn, {
          sessionId: intent.sessionId,
          revision: intent.revision,
        });

        return;
      case "btwCancel":
        // The webview is untrusted: only a topic id can name a question to stop.
        if (typeof intent.recordId === "string" && intent.recordId) {
          await this.client.send({ type: "btw_cancel", recordId: intent.recordId });
        }

        return;
      case "setBtwOpenTopic":
        // The webview is untrusted: only a topic id, or nothing to close, names a popup.
        if (intent.recordId === undefined || typeof intent.recordId === "string") {
          this.#btw.setOpenTopic(intent.recordId);
        }

        return;
      // Dictation fills the empty draft; omp records and transcribes.
      case "startDictation":
        // A capture starts only in an idle, ready conversation, so the text never races a turn.
        if (
          this.#lifecycle.connectionState === "ready" &&
          !this.#router.isStreaming() &&
          this.transcript.streamingMessage === undefined
        ) {
          await this.#dictation.start();
        }

        return;
      case "stopDictation":
        await this.#dictation.stop();

        return;
      case "dictationApplied":
        this.#dictation.applied(intent.captureId);

        return;
      // Answers to requests the CLI is blocking on.
      case "answerApproval":
        // Forward only the user's literal choice or dismissal, and only for a pending approval:
        // omp decides what each answer means.
        if ("cancelled" in intent) {
          this.#pendingRequests.cancelApproval(intent.requestId);
        } else {
          this.#pendingRequests.answerApproval(intent.requestId, intent.value);
        }

        return;
      case "answerForm":
        this.#pendingRequests.answerForm(intent);

        return;
      case "answerGenericRequest":
        this.#pendingRequests.answerGeneric(intent);

        return;
      // Editor actions the webview cannot perform itself.
      case "openFile":
        await this.editor.openFile(intent.path, intent.line);

        return;
      case "openToolOutput":
        if (intent.section === "input") {
          await this.#openToolInput(intent.toolCallId, intent.path);
        } else {
          await this.#openToolOutput(intent.toolCallId, intent.path);
        }

        return;
      case "openSkill":
        await this.#openSkill(intent.name, intent.path);

        return;
      case "requestMentions": {
        const maxResults = this.settings.get("mentionsMaxResults");
        const paths = await this.editor.findMentionCandidates(intent.requestId);
        this.#emitOutbound({
          kind: "mentionResults",
          requestId: intent.requestId,
          paths,
          maxResults,
        });

        return;
      }
      case "cancelMentionRequest":
        this.editor.cancelMentionCandidates(intent.requestId);

        return;
      case "requestIssues": {
        // The first page answers the request; each later page extends the open palette's list.
        const scan = new AbortController();
        this.#issueScans.set(intent.requestId, scan);
        try {
          let answered = false;
          for await (const catalog of this.editor.findIssues(scan.signal)) {
            if (scan.signal.aborted) {
              break;
            }
            this.#emitOutbound(
              answered
                ? { kind: "issuePage", requestId: intent.requestId, issues: catalog.issues }
                : { kind: "issueResults", requestId: intent.requestId, ...catalog },
            );
            answered = true;
          }
        } finally {
          this.#issueScans.delete(intent.requestId);
        }

        return;
      }
      case "cancelIssueRequest":
        this.#issueScans.get(intent.requestId)?.abort();

        return;
      case "requestSessionTree":
        this.#emitOutbound({
          kind: "sessionTreeResult",
          requestId: intent.requestId,
          tree: await this.sessionTree(),
        });

        return;
      // Model and thinking-level queries.
      case "setThinkingLevel":
        await this.setThinkingLevel(intent.level);

        return;
      case "cycleThinkingLevel":
        await this.cycleThinkingLevel();

        return;
      case "refreshSessionState":
        await this.#commands.refresh();

        return;
      case "enableLoop":
        // A click during a session change would turn the loop on in whichever session omp has then.
        if (this.#lifecycle.connectionState === "ready") {
          try {
            await this.#commands.enableLoop();
          } finally {
            // A turn that ended meanwhile held the queue for a loop omp then refused.
            if (this.#commands.loopState === undefined) {
              this.#queue.releaseHeld();
            }
          }
        }

        return;
      case "goal":
        if (intent.op === "budget") {
          // The field shows the new budget already, so it must also hear when nothing was sent.
          const isSet =
            this.#lifecycle.connectionState === "ready" &&
            (await this.#commands.setGoalBudget(intent.goalId, intent.tokenBudget));
          this.#emitOutbound({
            kind: isSet ? "goalBudgetSet" : "requestFailed",
            requestId: intent.requestId,
          });

          return;
        }

        // A click during a session change would act on the goal of whichever session omp has then.
        if (this.#lifecycle.connectionState !== "ready") {
          return;
        }
        if (intent.op !== "continue") {
          // omp resumes a goal without a turn unless its settings let goals go on by themselves.
          const sessionId = this.#commands.sessionState?.sessionId;
          const goalId = liveGoal(this.#commands.sessionState?.goal)?.id;
          const runCount = this.#router.runCount();
          await this.#commands.changeGoal(intent.op);

          // The click asks for one turn: none if omp ran one since, however short, or if the
          // session or its goal was replaced meanwhile.
          if (
            intent.op !== "resume" ||
            this.#router.runCount() !== runCount ||
            this.#lifecycle.connectionState !== "ready" ||
            this.#commands.sessionState?.sessionId !== sessionId ||
            liveGoal(this.#commands.sessionState?.goal)?.id !== goalId
          ) {
            return;
          }
        }

        // The goal can end, get a turn or yield to a loop while the click is on its way. Continuing a
        // running turn would also stop it first, and a stopped turn pauses the goal.
        if (
          liveGoal(this.#commands.sessionState?.goal)?.status === "active" &&
          this.#commands.sessionState?.isSettled === true &&
          this.#commands.loopState === undefined &&
          !this.#router.isStreaming() &&
          !this.#queue.isSteering()
        ) {
          await this.#queue.resumeAgent();
        }

        return;
      case "setModelPreset": {
        // Only a preset omp reports in `get_state` may be switched to.
        if (!modelPresetsOf(this.#commands.sessionState).names.includes(intent.preset)) {
          throw new TypeError("Invalid model preset name.");
        }
        await this.#queue.sendPrompt({
          id: randomUUID(),
          type: "prompt",
          message: `/modelpreset switch ${intent.preset}`,
        });

        return;
      }
      case "requestModels": {
        // Roles only decorate the list, so the models still arrive when omp cannot name them.
        const [models, rows] = await Promise.all([
          this.getAvailableModels(),
          this.#commands.getModelRoles().catch((error: unknown) => {
            this.logger.warn(`Could not read the model roles: ${errorMessage(error)}`);

            return [];
          }),
        ]);

        // Several providers can serve the same model id, so both name a model.
        const rowOf = new Map(rows.map((row) => [`${row.provider}/${row.id}`, row]));
        this.#emitOutbound({
          kind: "modelResults",
          requestId: intent.requestId,
          models: models.map((model) =>
            toModelSummary(model, rowOf.get(`${model.provider}/${model.id}`)),
          ),
        });

        return;
      }
      case "setModel":
        await this.setModel(intent.provider, intent.modelId, intent.thinkingLevel);

        return;
      case "requestSessionStats": {
        const stats = await this.client.send({ type: "get_session_stats" });
        this.#emitOutbound({
          kind: "sessionStats",
          requestId: intent.requestId,
          stats: toSessionStatsSummary(stats),
        });

        return;
      }
      case "requestContextBreakdown": {
        const breakdown = await this.client.send({ type: "get_context_breakdown" });
        this.#emitOutbound({ kind: "contextBreakdown", requestId: intent.requestId, breakdown });

        return;
      }
    }
  }

  /**
   * Starts a side question, opens a new topic's popup and answers the request. A failure is
   * shown as a notification and answers the request with a failure, so the draft stays.
   *
   * @param requestId correlation id of the webview request
   * @param question the question text, as typed
   * @param recordId the topic to continue; absent for a new topic
   * @param shown the session and conversation revision the composer showed when the user sent
   */
  async #askSideQuestion(
    requestId: string,
    question: unknown,
    recordId: unknown,
    shown: { sessionId: unknown; revision: unknown },
  ): Promise<void> {
    try {
      // The webview is untrusted: validate before anything reaches the CLI.
      if (typeof question !== "string" || !question.trim()) {
        throw new TypeError("The question is empty.");
      }
      if (recordId !== undefined && typeof recordId !== "string") {
        throw new TypeError("The topic id is not text.");
      }
      const { sessionId, revision } = shown;
      if (typeof sessionId !== "string" || typeof revision !== "number") {
        throw new TypeError("The question names no conversation.");
      }

      // A question typed in a session being left or already left never reaches the next one.
      // A session change bumps the revision only once omp has switched, so its state counts too.
      if (
        this.#lifecycle.connectionState !== "ready" ||
        sessionId !== this.#commands.sessionState?.sessionId ||
        revision !== this.#viewer.revision
      ) {
        this.notifier.warn(l10n.t("Side question not sent: the session changed."));
        this.#emitOutbound({ kind: "requestFailed", requestId });

        return;
      }
      // omp drafts a steering prompt when its `btw.inject` setting is on; the prompt reaches the agent
      // only when the user sends it.
      const { record } = await this.client.send({
        type: "btw",
        question,
        ...(recordId === undefined ? {} : { recordId }),
      });
      // A new topic opens its popup, unless a session change or a subagent view came meanwhile; omp
      // sent its first record before this reply, so the store knows it.
      if (
        recordId === undefined &&
        revision === this.#viewer.revision &&
        this.#viewer.snapshot() === undefined
      ) {
        this.#btw.setOpenTopic(record.id);
      }
      this.#emitOutbound({ kind: "btwStarted", requestId });
    } catch (error) {
      this.notifier.error(l10n.t("Side question failed: {0}", errorMessage(error)));
      this.#emitOutbound({ kind: "requestFailed", requestId });
    }
  }

  /**
   * Sends the steering prompt the latest turn of the open topic drafted to the main agent, as
   * text. The prompt is read from the host's own copy of the topic, never from the webview. The
   * topic closes before anything is awaited, so a second click is refused even before the webview
   * learns of the close, while reopening the topic and sending again still works.
   *
   * @param recordId the topic the popup showed
   * @param turn the index of the turn the popup showed as latest
   * @param shown the session and conversation revision the popup showed when the user clicked
   */
  async #sendSideQuestionPrompt(
    recordId: unknown,
    turn: unknown,
    shown: { sessionId: unknown; revision: unknown },
  ): Promise<void> {
    // A click from a stale view, a closed popup or an older turn sends nothing.
    const topic = this.#btw.snapshot().find((candidate) => candidate.id === recordId);
    const latest = topic?.followUps?.at(-1) ?? topic;
    if (
      !topic ||
      !latest ||
      recordId !== this.#btw.openTopicId() ||
      turn !== (topic.followUps?.length ?? 0) ||
      latest.status !== "complete" ||
      this.#lifecycle.connectionState !== "ready" ||
      shown.sessionId !== this.#commands.sessionState?.sessionId ||
      shown.revision !== this.#viewer.revision
    ) {
      this.logger.warn("Ignoring a side-question prompt the view no longer shows.");

      return;
    }

    // Only a prompt omp would take as text is sent; the card shows the others without a button.
    const prompt = splitInject(latest.answer, latest.question)?.prompt;
    if (prompt === undefined || isCommandPrompt(prompt)) {
      this.logger.warn("Ignoring a side-question prompt that is missing or a command.");

      return;
    }

    // Close first, then send it as typed text that never turns into the continue shortcut.
    this.#btw.setOpenTopic(undefined);
    await this.#queue.submit({ kind: "prompt", text: prompt }, { literal: true });
  }

  /**
   * Opens authoritative tool output without accepting document contents from the webview.
   *
   * @param toolCallId the completed or currently running call to inspect
   * @param path the subagent path of the transcript that shows the call; empty for the main chat
   */
  async #openToolOutput(toolCallId: string, path: unknown): Promise<void> {
    // An empty id cannot identify a call, and a view that is no longer open cannot name one.
    if (typeof toolCallId !== "string" || !toolCallId || !this.#viewer.isShowing(path)) {
      return;
    }

    // The call belongs to the transcript on screen: the open subagent's, or the main one.
    const transcript = this.#viewer.openTranscript() ?? this.transcript;

    // Prefer the final transcript result over any remaining streamed preview.
    const active = transcript.activeTools.get(toolCallId);
    let name = active?.name;
    let output = active?.partialResult;
    for (let index = transcript.entries.length - 1; index >= 0; index--) {
      const entry = transcript.entries[index];
      if (
        entry?.type === "message" &&
        entry.message.role === "toolResult" &&
        entry.message.toolCallId === toolCallId
      ) {
        name = entry.message.toolName;
        output = entry.message;
        break;
      }
    }
    // A call with no rendered name or output has nothing to open.
    if (!name || output === undefined) {
      return;
    }

    // Preserve all text parts and identify images without exposing their encoded data.
    const content = isRecord(output) ? output.content : output;
    const text =
      typeof content === "string"
        ? content
        : Array.isArray(content)
          ? content
              .map((part: unknown) =>
                isRecord(part) && part.type === "text" && typeof part.text === "string"
                  ? part.text
                  : isRecord(part) && part.type === "image"
                    ? "[Image output]"
                    : "",
              )
              .join("\n")
          : "";

    // Report editor failures without including potentially sensitive output in the error.
    try {
      await this.editor.openToolOutput(l10n.t("{0} tool output", name), text);
    } catch {
      this.notifier.error(l10n.t("Unable to open tool output in the editor."));
    }
  }

  /**
   * Opens a tool call's arguments from the host transcript, never text supplied by the webview.
   *
   * @param toolCallId the completed or currently running call to inspect
   * @param path the subagent path of the transcript that shows the call; empty for the main chat
   */
  async #openToolInput(toolCallId: string, path: unknown): Promise<void> {
    // An empty id cannot identify a call, and a view that is no longer open cannot name one.
    if (typeof toolCallId !== "string" || !toolCallId || !this.#viewer.isShowing(path)) {
      return;
    }

    // A running call carries its arguments; others keep them in the assistant message that made them.
    const transcript = this.#viewer.openTranscript() ?? this.transcript;
    const active = transcript.activeTools.get(toolCallId);
    let name = active?.name;
    let args = active?.args;
    // Takes the call's name and arguments from an assistant message that made it.
    const readCall = (message: typeof transcript.streamingMessage) => {
      if (message?.role === "assistant") {
        for (const part of message.content) {
          if (part.type === "toolCall" && part.id === toolCallId) {
            name = part.name;
            args = part.arguments;
            break;
          }
        }
      }
    };

    // A pending call is still in the streaming message; a finished one is in a saved entry.
    if (name === undefined) {
      readCall(transcript.streamingMessage);
    }
    for (let index = transcript.entries.length - 1; name === undefined && index >= 0; index--) {
      const entry = transcript.entries[index];
      if (entry?.type === "message") {
        readCall(entry.message);
      }
    }
    // A call the transcript does not know has nothing to open.
    if (!name) {
      return;
    }

    // A bash command and eval code, including eval's older cell formats, read as written.
    const values = isRecord(args) ? args : {};
    let text: string | undefined;
    if (name === "bash" && typeof values.command === "string") {
      text = values.command;
    } else if (["eval", "js", "python", "notebook"].includes(name)) {
      if (typeof values.code === "string") {
        text = values.code;
      } else if (typeof values.input === "string") {
        text = values.input;
      } else if (Array.isArray(values.cells)) {
        text = values.cells
          .map((cell: unknown) =>
            isRecord(cell) && typeof cell.code === "string" ? cell.code : "",
          )
          .join("\n\n");
      }
    }

    // Every other tool, and any argument shape not read above, shows all arguments as formatted JSON.
    text ??= JSON.stringify(args ?? {}, null, 2);

    // Report editor failures without including the arguments in the error.
    try {
      await this.editor.openToolOutput(l10n.t("{0} tool input", name), text);
    } catch {
      this.notifier.error(l10n.t("Unable to open tool input in the editor."));
    }
  }

  /**
   * Opens a skill's stored content without accepting document contents from the webview.
   *
   * @param name the skill the reader chose
   * @param path the subagent path of the transcript that lists the skill; empty for the main chat
   */
  async #openSkill(name: unknown, path: unknown): Promise<void> {
    // An empty name cannot identify a skill, and a view that is no longer open cannot name one.
    if (typeof name !== "string" || !name || !this.#viewer.isShowing(path)) {
      return;
    }

    // The skill belongs to the transcript on screen: the open subagent's, or the main one.
    const transcript = this.#viewer.openTranscript() ?? this.transcript;
    const content = transcript.skills.get(name);
    if (content === undefined) {
      return;
    }

    // Report editor failures without including the skill's content in the error.
    try {
      await this.editor.openToolOutput(l10n.t("{0} skill", name), content);
    } catch {
      this.notifier.error(l10n.t("Unable to open the skill in the editor."));
    }
  }

  /**
   * Fans a one-off message (not a state change) out to the webview listeners.
   *
   * @param message the message to broadcast
   */
  #emitOutbound(message: ConversationMessage): void {
    this.#publisher.outbound(message);
  }

  /** Releases subscriptions and pending requests owned by the controller. */
  dispose(): void {
    // Disposal is idempotent: a second call must not touch listeners again.
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;

    // Release every subscription, then answer each open dialog once while the CLI can still hear it.
    // A capture of a closed conversation ends quietly: its start may still fail as the client closes.
    this.#eventSubscription.dispose();
    this.#exitSubscription.dispose();
    this.#activeFileSubscription?.dispose();
    this.#dictation.clear();
    this.#publisher.dispose();
    for (const scan of this.#issueScans.values()) {
      scan.abort();
    }
    this.#queue.resetEchoes();
    this.#pendingRequests.leaveSession();
  }
}
