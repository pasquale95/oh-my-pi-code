// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { DroppedFile } from "../../protocol/dropped-files";
import type {
  HostSnapshot,
  PendingForm,
  PendingFormPayload,
  SubagentView,
} from "../../protocol/host-state";
import type { ContextCategoryBreakdown } from "../../protocol/omp";
import type {
  ContextChipPush,
  ConversationIntent,
  IssueCatalog,
  ModelSummary,
  SessionListItem,
  SessionStatsSummary,
  SessionTree,
  WebviewConversationMessage,
} from "../../protocol/webview-messages";
import {
  HostRequests,
  type IssueCatalogRequest,
  type MentionCatalogRequest,
} from "./host-requests";
import { OptimisticTranscript } from "./optimistic-transcript";
import { applyDelta } from "./snapshot-reducer";

export type { MentionCatalogRequest } from "./host-requests";

/** Whether the user went deeper into a subagent, or back. */
type NavigationDirection = "open" | "back";

// Shared empty lists, so a projected view keeps stable references between updates.
const NO_IDS: readonly string[] = [];
const NO_QUEUE: HostSnapshot["pendingQueue"] = [];

/**
 * Anchors the countdown when the question arrives, even if its tab is hidden.
 *
 * @param ask the pending form sent by the host
 * @returns the form with a deadline on the webview's clock if timed
 */
function anchorQuestionTime(ask: PendingFormPayload | undefined): PendingForm | undefined {
  if (ask?.remainingMs === undefined) {
    return ask;
  }

  // The host's duration is relative to receipt, not to the form's first render.
  const { remainingMs, ...form } = ask;

  return { ...form, deadlineMs: performance.now() + remainingMs };
}

/**
 * Shows a subagent's transcript in place of the main one. Everything that reads
 * the transcript renders the subagent unchanged; the main session's requests,
 * settings and connection stay as they are.
 *
 * @param view the rendered main snapshot
 * @param subagent the open subagent view
 * @returns the snapshot the chat view renders
 */
function withSubagentTranscript(view: HostSnapshot, subagent: SubagentView): HostSnapshot {
  // A subagent works while it runs, which drives the activity indicator and the Stop button.
  const status = view.subagents.find((worker) => worker.id === subagent.path.at(-1))?.status;

  return {
    ...view,
    entries: subagent.entries,
    streamingMessage: subagent.streamingMessage,
    activeTools: subagent.activeTools,
    isStreaming: status === "running" || status === "pending",
    // An advisor review pause belongs to the main run, not to the subagent shown.
    advisorWait: undefined,
    // A subagent's messages cannot be branched from, and it has no queue or hidden history.
    branchableEntryIds: NO_IDS,
    pendingQueue: NO_QUEUE,
    earlierHistory: undefined,
  };
}

/**
 * Stores the host snapshot and coordinates transient webview state.
 */
export class HostStore {
  // Latest authoritative state received from the host.
  private snapshot: HostSnapshot | undefined;
  // Rendered state with optimistic prompts applied.
  private view: HostSnapshot | undefined;
  // Revision of the authoritative transcript replacement.
  transcriptRevision = 0;
  // Revision of the prompts the reader sent, including queued and steered ones.
  sendRevision = 0;
  // Local prompt echoes awaiting host confirmation.
  private readonly transcript = new OptimisticTranscript();
  // Pending queries sent to the host.
  private readonly requests = new HostRequests((intent) => this.sendIntent(intent));
  // Subscribers to rendered state changes.
  private readonly listeners = new Set<() => void>();
  // Subscribers to editor context pushed into the composer.
  private readonly contextChipListeners = new Set<(chip: ContextChipPush) => void>();
  // Editor context received before the composer has mounted.
  private readonly pendingContextChips: ContextChipPush[] = [];
  // Subscribers to composer focus requests.
  private readonly focusComposerListeners = new Set<() => void>();
  // Subscribers to keyboard requests that start or stop a dictation.
  private readonly dictationShortcutListeners = new Set<() => void>();
  // Subscribers to requests that open the session picker.
  private readonly sessionPickerListeners = new Set<() => void>();
  // Subscribers to host requests that reveal a pending control.
  private readonly revealListeners = new Set<(requestId: string | undefined) => void>();
  // Latest reveal received before the app has subscribed.
  private pendingRevealRequestId: string | undefined;
  // Distinguishes a pending composer fallback from no pending reveal.
  private hasPendingReveal = false;
  // Model catalog from the last successful reply; the CLI process owns it, so a lost connection clears it.
  private modelCatalog: readonly ModelSummary[] | undefined;
  // Catalog request already in flight, shared by lookups that miss the cache at the same time.
  private modelCatalogRequest: Promise<unknown> | undefined;
  // True from asking the host to open or leave a subagent until the host shows the result.
  private navigating = false;
  // Conversation revision in which the user last asked to open or leave a subagent.
  private navigationRevision = 0;
  // Subscribers told that the view the user asked for is about to show.
  private readonly navigationListeners = new Set<(direction: NavigationDirection) => void>();

  /**
   * Creates a store with an outbound host message sink.
   *
   * @param post sends an intent to the host
   */
  constructor(
    // Outbound sink for host-bound intents.
    private readonly post: (intent: ConversationIntent) => void = () => {},
  ) {}

  /**
   * Registers a listener for rendered snapshot changes.
   *
   * @param listener the callback to notify
   * @returns a function that removes the listener
   */
  subscribe = (listener: () => void): (() => void) => {
    // Keep each subscriber until its returned unsubscribe function is called.
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * Returns the cached rendered snapshot.
   *
   * @returns the view, or undefined before the first snapshot
   */
  getSnapshot = (): HostSnapshot | undefined => this.view;

  /**
   * Reports whether the chat view is changing conversation: the user opened or
   * left a subagent and the host has not shown the result yet. Actions on the
   * conversation wait, because they would reach a conversation the user no
   * longer sees.
   *
   * @returns true while a subagent is being opened or left
   */
  isNavigating = (): boolean => this.navigating;

  /**
   * Names the conversation on screen, so the host can refuse an action meant
   * for a conversation it has already left.
   *
   * @returns the subagent path on screen, empty for the main chat
   */
  viewPath(): readonly string[] {
    return this.snapshot?.subagentView?.path ?? NO_IDS;
  }

  /**
   * Names the conversation revision on screen, so the host can refuse a click
   * made in a conversation it has already left.
   *
   * @returns the number of session changes the host had accepted when the view was drawn
   */
  conversationRevision(): number {
    return this.snapshot?.conversationRevision ?? 0;
  }

  /**
   * Subscribes to editor context pushed into the composer.
   *
   * @param listener the callback to notify
   * @returns a function that removes the listener
   */
  onContextChip(listener: (chip: ContextChipPush) => void): () => void {
    // Composer context is transient and does not belong in the snapshot.
    this.contextChipListeners.add(listener);
    for (const chip of this.pendingContextChips.splice(0)) {
      listener(chip);
    }

    return () => this.contextChipListeners.delete(listener);
  }

  /**
   * Subscribes to the moment the conversation the user asked for is ready but the one being left
   * is still on screen. A view that changes for any other reason is not reported.
   *
   * @param listener the callback to notify
   * @returns a function that removes the listener
   */
  onNavigate(listener: (direction: NavigationDirection) => void): () => void {
    this.navigationListeners.add(listener);

    return () => this.navigationListeners.delete(listener);
  }

  /**
   * Subscribes to requests to focus the composer.
   *
   * @param listener the callback to notify
   * @returns a function that removes the listener
   */
  onFocusComposer(listener: () => void): () => void {
    // Focus requests are transient and do not belong in the snapshot.
    this.focusComposerListeners.add(listener);
    return () => this.focusComposerListeners.delete(listener);
  }

  /**
   * Subscribes to keyboard requests that start or stop a dictation.
   *
   * @param listener the callback to notify
   * @returns a function that removes the listener
   */
  onDictationShortcut(listener: () => void): () => void {
    // Shortcuts are transient user actions and do not belong in the snapshot.
    this.dictationShortcutListeners.add(listener);
    return () => this.dictationShortcutListeners.delete(listener);
  }

  /**
   * Subscribes to requests that open the session picker.
   *
   * @param listener the callback to notify
   * @returns a function that removes the listener
   */
  onOpenSessionPicker(listener: () => void): () => void {
    // Opening a picker is a transient view action and does not belong in the snapshot.
    this.sessionPickerListeners.add(listener);
    return () => this.sessionPickerListeners.delete(listener);
  }

  /**
   * Asks the header to open the session picker, as `/resume` in the composer does.
   */
  openSessionPicker(): void {
    for (const listener of this.sessionPickerListeners) {
      listener();
    }
  }

  /**
   * Subscribes to requests that reveal a pending control or the composer.
   *
   * @param listener the callback receiving an optional pending request identifier
   * @returns a function that removes the listener
   */
  onReveal(listener: (requestId: string | undefined) => void): () => void {
    // Retain the latest reveal until the app can render its target.
    this.revealListeners.add(listener);
    if (this.hasPendingReveal) {
      const requestId = this.pendingRevealRequestId;
      this.hasPendingReveal = false;
      this.pendingRevealRequestId = undefined;
      listener(requestId);
    }

    return () => this.revealListeners.delete(listener);
  }

  /**
   * Routes host replies, transient events and authoritative state updates.
   *
   * @param message the message received from the host
   */
  handleMessage(message: WebviewConversationMessage): void {
    // Route replies and transient events without changing authoritative state.
    switch (message?.kind) {
      case "mentionResults":
      case "mentionPathResults":
      case "issueResults":
      case "issuePage":
      case "modelResults":
      case "sessionStats":
      case "contextBreakdown":
      case "sessionResults":
      case "sessionTreeResult":
      case "btwStarted":
      case "requestFailed":
        this.requests.handleMessage(message);
        return;
      case "addContextChip":
        if (this.contextChipListeners.size === 0) {
          this.pendingContextChips.push(message.chip);
        }
        for (const listener of this.contextChipListeners) {
          listener(message.chip);
        }
        return;
      case "focusComposer":
        for (const listener of this.focusComposerListeners) {
          listener();
        }
        return;
      case "dictationShortcut":
        for (const listener of this.dictationShortcutListeners) {
          listener();
        }
        return;
      case "reveal":
        if (this.revealListeners.size === 0) {
          this.pendingRevealRequestId = message.requestId;
          this.hasPendingReveal = true;
        }
        for (const listener of this.revealListeners) {
          listener(message.requestId);
        }
        return;
      case "promptSettled":
        if (this.transcript.settle(message.echoId)) {
          this.publish();
        }
        return;
      case "snapshot": {
        // A replacement invalidates local work before publishing its new state.
        this.requests.reset();
        this.transcript.reset();
        this.transcriptRevision++;
        this.navigating = false;
        const state = message.state;
        const pendingAsk = anchorQuestionTime(state.pendingAsk);
        this.snapshot = pendingAsk === state.pendingAsk ? state : { ...state, pendingAsk };
        this.publish();
        return;
      }
      case "delta": {
        // Deltas need a complete starting snapshot.
        if (!this.snapshot) {
          return;
        }

        // Retire CLI queries when their connection or session identity changes; file checks do not need the CLI.
        const previous = this.snapshot;
        const delta = message.delta;
        const next = applyDelta(
          previous,
          delta.kind === "pendingAsk" && delta.value?.remainingMs !== undefined
            ? { ...delta, value: anchorQuestionTime(delta.value) }
            : delta,
        );
        const wasConnected =
          previous.connectionState === "ready" || previous.connectionState === "streaming";
        const isConnected =
          next.connectionState === "ready" || next.connectionState === "streaming";
        if (
          (wasConnected && !isConnected) ||
          previous.sessionState?.sessionId !== next.sessionState?.sessionId
        ) {
          this.requests.reset(true);
        }
        // A new CLI process may serve a different catalog, and no longer answers a navigation.
        if (wasConnected && !isConnected) {
          this.modelCatalog = undefined;
          this.navigating = false;
        }

        // Rehydration supersedes local echoes from the old transcript.
        if (message.delta.kind === "entriesReplaced") {
          this.transcript.reset();
          this.transcriptRevision++;
        }
        // Opening, leaving or reloading a subagent replaces the transcript on screen.
        if (message.delta.kind === "subagentView") {
          this.transcriptRevision++;
          this.announceNavigation(previous, next);
          this.navigating = false;
        }
        this.snapshot = next;
        this.publish();
        return;
      }
      default:
        // Unknown messages must not interrupt the view or expose their contents.
        console.warn("Ignoring unknown host message kind");
    }
  }

  /**
   * Tells subscribers about a view the user asked for, before it is drawn. A refused request keeps
   * its level and a changed session closes the view by itself, so neither counts.
   *
   * @param previous the snapshot on screen
   * @param next the snapshot about to show
   */
  private announceNavigation(previous: HostSnapshot, next: HostSnapshot): void {
    const from = previous.subagentView?.path.length ?? 0;
    const to = next.subagentView?.path.length ?? 0;
    if (
      !this.navigating ||
      from === to ||
      this.navigationRevision !== this.conversationRevision()
    ) {
      return;
    }
    for (const listener of this.navigationListeners) {
      listener(to > from ? "open" : "back");
    }
  }

  /**
   * Rebuilds the cached view before notifying subscribers.
   */
  private publish(): void {
    // Publish a stable snapshot before any subscriber reads it.
    const view = this.transcript.view(this.snapshot);
    this.view = view?.subagentView ? withSubagentTranscript(view, view.subagentView) : view;
    for (const listener of this.listeners) {
      listener();
    }
  }

  /**
   * Posts an intent and presents eligible prompts immediately.
   *
   * @param intent the intent to send
   * @param options local presentation options
   */
  sendIntent(intent: ConversationIntent, options?: { echo?: boolean }): void {
    // Present eligible prompts before forwarding their correlated intent.
    const prepared = this.transcript.prepare(intent, this.snapshot, options?.echo !== false);

    // A prompt the reader sends, even a queued one, returns the transcript to the bottom.
    const sent =
      (intent.kind === "prompt" && options?.echo !== false) ||
      intent.kind === "steerQueuedPrompt" ||
      intent.kind === "steerSubagent";
    if (sent) {
      this.sendRevision++;
    }
    // The conversation on screen stays until the host shows the one the user asked for.
    const navigates = intent.kind === "openSubagent" || intent.kind === "closeSubagent";
    if (navigates) {
      this.navigating = true;
      this.navigationRevision = this.conversationRevision();
    }
    if (prepared.changed || sent || navigates) {
      this.publish();
    }

    // The host remains responsible for executing the intent.
    this.post(prepared.intent);
  }

  /**
   * Requests a cancellable workspace mention catalog.
   *
   * @returns the catalog promise and its cancellation operation
   */
  requestMentions(): MentionCatalogRequest {
    return this.requests.requestMentions();
  }

  /**
   * Asks the host which mention references name files.
   *
   * @param paths working-folder-relative or absolute references to check
   * @returns the references confirmed to be files
   */
  async validateMentionPaths(paths: readonly string[]): Promise<readonly string[]> {
    return this.requests.validateMentionPaths(paths);
  }

  /**
   * Asks the host to open the native file picker.
   *
   * @returns the picked file paths, empty when the picker was cancelled
   */
  async pickFiles(): Promise<readonly string[]> {
    return this.requests.pickFiles();
  }

  /**
   * Asks the host to save copies of dropped files with the session.
   *
   * @param files the files to save
   * @param sessionId the session on screen when the user sent the message
   * @returns the path of each copy, in the given order
   */
  async saveDroppedFiles(
    files: readonly DroppedFile[],
    sessionId: string,
  ): Promise<readonly string[]> {
    return this.requests.saveDroppedFiles(files, sessionId);
  }

  /**
   * Requests the open GitHub issues and pull requests.
   *
   * @param onUpdate receives the whole catalog each time a later page extends it
   * @returns the first-page promise and its cancellation function
   */
  requestIssues(onUpdate: (catalog: IssueCatalog) => void): IssueCatalogRequest {
    return this.requests.requestIssues(onUpdate);
  }

  /**
   * Requests the user-message tree of the current session.
   *
   * @returns the session tree
   */
  async requestSessionTree(): Promise<SessionTree> {
    return this.requests.requestSessionTree();
  }

  /**
   * Asks the host to change the token budget of a goal.
   *
   * @param goalId the goal the user changed
   * @param tokenBudget the new budget, absent for no limit
   * @returns resolves once omp took the budget, and rejects when the goal keeps its old one
   */
  async setGoalBudget(goalId: string, tokenBudget?: number): Promise<void> {
    return this.requests.setGoalBudget(goalId, tokenBudget);
  }

  /**
   * Asks the host to start a side question in the session and conversation on screen. The host
   * answers once omp accepted it, and refuses it once the user's view is stale.
   *
   * @param question the question text, as typed
   * @param recordId the topic to continue; absent for a new topic
   * @returns resolves once omp accepted the question
   */
  async requestBtw(question: string, recordId?: string): Promise<void> {
    // No session on screen names none, so the host refuses the question.
    const sessionId = this.snapshot?.sessionState?.sessionId ?? "";

    return this.requests.requestBtw(question, recordId, sessionId, this.conversationRevision());
  }

  /**
   * Asks the host to send a side answer's steering prompt to the main agent. The host checks that
   * the session, the open topic and its latest turn are still the ones on screen.
   *
   * @param recordId the open topic
   * @param turn the index of the turn whose prompt to send: 0 for the opening one
   */
  sendBtwPrompt(recordId: string, turn: number): void {
    // No session on screen names none, so the host refuses the prompt.
    const sessionId = this.snapshot?.sessionState?.sessionId ?? "";
    this.sendIntent({
      kind: "sendBtwPrompt",
      recordId,
      turn,
      sessionId,
      revision: this.conversationRevision(),
    });
  }

  /**
   * Stops the running side question of a topic.
   *
   * @param recordId the topic whose question to stop
   */
  cancelBtw(recordId: string): void {
    this.sendIntent({ kind: "btwCancel", recordId });
  }

  /**
   * Requests the available models and keeps the reply for model lookups.
   *
   * @returns the model catalog
   */
  async requestModels(): Promise<readonly ModelSummary[]> {
    const models = await this.requests.requestModels();
    this.modelCatalog = models;

    return models;
  }

  /**
   * Finds one model in the catalog, asking the host again only when the kept
   * catalog does not list it, for example a model added since the last reply.
   *
   * @param provider the provider id serving the model
   * @param id the catalog id of the model
   * @returns the catalog entry, or undefined when the host does not list it
   */
  async findModel(provider: string | undefined, id: string): Promise<ModelSummary | undefined> {
    const match = () =>
      this.modelCatalog?.find((model) => model.provider === provider && model.id === id);
    if (match()) {
      return match();
    }

    // Lookups that miss together wait for one shared request.
    this.modelCatalogRequest ??= this.requestModels().finally(() => {
      this.modelCatalogRequest = undefined;
    });
    await this.modelCatalogRequest;

    return match();
  }

  /**
   * Requests current session statistics.
   *
   * @returns the statistics summary
   */
  async requestSessionStats(): Promise<SessionStatsSummary> {
    return this.requests.requestSessionStats();
  }

  /**
   * Requests what fills the main session's context window.
   *
   * @returns the window, its used tokens and every category in display order
   */
  async requestContextBreakdown(): Promise<ContextCategoryBreakdown> {
    return this.requests.requestContextBreakdown();
  }

  /**
   * Requests the available sessions.
   *
   * @returns the session list
   */
  async requestSessions(): Promise<readonly SessionListItem[]> {
    return this.requests.requestSessions();
  }

  /**
   * Asks the host to delete a session once the user confirms it.
   *
   * @param path the session file to delete
   * @returns the session list after the deletion or its cancellation
   */
  async deleteSession(path: string): Promise<readonly SessionListItem[]> {
    return this.requests.deleteSession(path);
  }

  /**
   * Releases pending requests when the webview is torn down.
   */
  dispose(): void {
    this.requests.dispose();
  }
}
