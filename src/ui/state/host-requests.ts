// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { DroppedFile } from "../../protocol/dropped-files";
import type { ContextCategoryBreakdown } from "../../protocol/omp";
import type {
  ConversationIntent,
  ConversationMessage,
  IssueCatalog,
  MentionCatalog,
  ModelSummary,
  SessionListItem,
  SessionStatsSummary,
  SessionTree,
} from "../../protocol/webview-messages";

const REQUEST_DEADLINE_MS = 30_000;

type QueryReplyKind =
  | "mentionResults"
  | "mentionPathResults"
  | "issueResults"
  | "modelResults"
  | "sessionStats"
  | "contextBreakdown"
  | "sessionResults"
  | "sessionTreeResult"
  | "btwStarted"
  | "goalBudgetSet";

type QueryResultByReplyKind = {
  // Result carried by a mentionResults reply.
  mentionResults: MentionCatalog;
  // Result carried by a mentionPathResults reply.
  mentionPathResults: readonly string[];
  // Result carried by an issueResults reply.
  issueResults: IssueCatalog;
  // Result carried by a modelResults reply.
  modelResults: readonly ModelSummary[];
  // Result carried by a sessionStats reply.
  sessionStats: SessionStatsSummary;
  // Result carried by a contextBreakdown reply.
  contextBreakdown: ContextCategoryBreakdown;
  // Result carried by a sessionResults reply.
  sessionResults: readonly SessionListItem[];
  // Result carried by a sessionTreeResult reply.
  sessionTreeResult: SessionTree;
  // A btwStarted reply carries nothing but its acceptance.
  btwStarted: undefined;
  // A goalBudgetSet reply carries nothing but its acceptance.
  goalBudgetSet: undefined;
};

type QueryResult = QueryResultByReplyKind[QueryReplyKind];

type PendingQuery = {
  // The host reply kind that may settle this request.
  readonly replyKind: QueryReplyKind;
  // Resolves the caller's promise with its typed result.
  readonly resolve: (result: QueryResult) => void;
  // Rejects the caller's promise on host failure, timeout, reset or disposal.
  readonly reject: (reason: unknown) => void;
  // The local deadline timer, cleared on settlement; absent while the host waits for the user.
  readonly timer: NodeJS.Timeout | undefined;
};

type StartedRequest<Result> = {
  // Correlation id sent with the request intent.
  readonly requestId: string;
  // The caller's promise for the typed result.
  readonly promise: Promise<Result>;
};

/**
 * One cancellable request for a workspace file catalog.
 */
export interface MentionCatalogRequest {
  // Promise for the workspace file catalog.
  readonly catalog: Promise<MentionCatalog>;
  // Cancels the host catalog request.
  cancel(): void;
}

/**
 * One cancellable request for the issue catalog, whose later pages arrive as updates.
 */
export interface IssueCatalogRequest {
  // Promise for the first page of the issue catalog.
  readonly catalog: Promise<IssueCatalog>;
  // Stops later pages from reaching the caller and drops a pending first page.
  cancel(): void;
}

type IssueList = {
  // Receives the whole catalog each time a later page extends it.
  readonly onUpdate: (catalog: IssueCatalog) => void;
  // The catalog received so far; absent until the first page settles the request.
  catalog?: IssueCatalog;
};

/**
 * Correlates webview catalog queries with their host replies and bounds local waits.
 */
export class HostRequests {
  readonly #pending = new Map<string, PendingQuery>();
  // Issue requests that still accept later pages, by request id.
  readonly #issueLists = new Map<string, IssueList>();
  #disposed = false;

  /**
   * Creates a query owner that sends intents through the supplied host connection.
   *
   * @param sendIntent sends an intent to the extension host
   * @param deadlineMs local wait deadline; defaults to the fixed production deadline
   */
  constructor(
    private readonly sendIntent: (intent: ConversationIntent) => void,
    private readonly deadlineMs = REQUEST_DEADLINE_MS,
  ) {}

  /**
   * Requests a workspace catalog for one open mention palette.
   *
   * @returns the catalog promise and an idempotent cancellation function
   */
  requestMentions(): MentionCatalogRequest {
    // Bind the palette's cancellation to this request identity.
    const request = this.#openRequest("mentionResults", (requestId) => ({
      kind: "requestMentions",
      requestId,
    }));

    return {
      catalog: request.promise,
      cancel: () => {
        this.#reject(request.requestId, this.#abortError(), true);
      },
    };
  }

  /**
   * Asks the host which mention references name files.
   *
   * @param paths working-folder-relative or absolute references to check
   * @returns promise resolving to the references confirmed to be files
   */
  async validateMentionPaths(paths: readonly string[]): Promise<readonly string[]> {
    return this.#openRequest("mentionPathResults", (requestId) => ({
      kind: "validateMentionPaths",
      requestId,
      paths: [...paths],
    })).promise;
  }

  /**
   * Asks the host to open the native file picker. The user can keep the picker open as
   * long as they like, so this wait has no deadline; a reset or disposal still ends it.
   *
   * @returns promise resolving to the picked file paths, empty when the picker was cancelled
   */
  async pickFiles(): Promise<readonly string[]> {
    return this.#openRequest(
      "mentionPathResults",
      (requestId) => ({ kind: "pickFiles", requestId }),
      false,
    ).promise;
  }

  /**
   * Asks the host to save copies of dropped files with the session.
   *
   * @param files the files to save
   * @param sessionId the session on screen when the user sent the message
   * @returns promise resolving to the path of each copy, in the given order
   */
  async saveDroppedFiles(
    files: readonly DroppedFile[],
    sessionId: string,
  ): Promise<readonly string[]> {
    return this.#openRequest("mentionPathResults", (requestId) => ({
      kind: "saveDroppedFiles",
      requestId,
      sessionId,
      files,
    })).promise;
  }

  /**
   * Requests the open GitHub issues and pull requests for one open issue palette.
   *
   * @param onUpdate receives the whole catalog each time a later page extends it
   * @returns the first-page promise and an idempotent cancellation function
   */
  requestIssues(onUpdate: (catalog: IssueCatalog) => void): IssueCatalogRequest {
    // Register the page listener under the same request identity as the first reply.
    const request = this.#openRequest("issueResults", (requestId) => ({
      kind: "requestIssues",
      requestId,
    }));
    this.#issueLists.set(request.requestId, { onUpdate });

    return {
      catalog: request.promise,
      cancel: () => {
        this.#cancelIssueScan(request.requestId);
        this.#reject(request.requestId, this.#abortError(), false);
      },
    };
  }

  /**
   * Requests the narrowed model catalog.
   *
   * @returns promise resolving to the model catalog
   */
  async requestModels(): Promise<readonly ModelSummary[]> {
    return this.#openRequest("modelResults", (requestId) => ({
      kind: "requestModels",
      requestId,
    })).promise;
  }

  /**
   * Requests the narrowed session statistics.
   *
   * @returns promise resolving to the current session statistics
   */
  async requestSessionStats(): Promise<SessionStatsSummary> {
    return this.#openRequest("sessionStats", (requestId) => ({
      kind: "requestSessionStats",
      requestId,
    })).promise;
  }

  /**
   * Requests what fills the main session's context window.
   *
   * @returns promise resolving to the window, its used tokens and every category in display order
   */
  async requestContextBreakdown(): Promise<ContextCategoryBreakdown> {
    return this.#openRequest("contextBreakdown", (requestId) => ({
      kind: "requestContextBreakdown",
      requestId,
    })).promise;
  }

  /**
   * Requests the newest-first session list.
   *
   * @returns promise resolving to the session list
   */
  async requestSessions(): Promise<readonly SessionListItem[]> {
    return this.#openRequest("sessionResults", (requestId) => ({
      kind: "requestSessions",
      requestId,
    })).promise;
  }

  /**
   * Requests the user-message tree of the current session.
   *
   * @returns promise resolving to the session tree
   */
  async requestSessionTree(): Promise<SessionTree> {
    return this.#openRequest("sessionTreeResult", (requestId) => ({
      kind: "requestSessionTree",
      requestId,
    })).promise;
  }

  /**
   * Asks the host to start a side question.
   *
   * @param question the question text, as typed
   * @param recordId the topic to continue; absent for a new topic
   * @param sessionId the session on screen when the user sent the question
   * @param revision the conversation revision on screen when the user sent the question
   * @returns promise resolving once omp accepted the question
   */
  async requestBtw(
    question: string,
    recordId: string | undefined,
    sessionId: string,
    revision: number,
  ): Promise<void> {
    return this.#openRequest("btwStarted", (requestId) => ({
      kind: "btw",
      requestId,
      question,
      ...(recordId === undefined ? {} : { recordId }),
      sessionId,
      revision,
    })).promise;
  }

  /**
   * Asks the host to change the token budget of a goal.
   *
   * @param goalId the goal the user changed
   * @param tokenBudget the new budget, absent for no limit
   * @returns promise resolving once omp took the budget
   */
  async setGoalBudget(goalId: string, tokenBudget?: number): Promise<void> {
    return this.#openRequest("goalBudgetSet", (requestId) => ({
      kind: "goal",
      op: "budget",
      requestId,
      goalId,
      ...(tokenBudget === undefined ? {} : { tokenBudget }),
    })).promise;
  }

  /**
   * Asks the host to delete a session once the user confirms it. The host answers only after
   * the user has decided, so this wait has no deadline; a reset or disposal still ends it.
   *
   * @param path the session file to delete
   * @returns promise resolving to the session list after the deletion or its cancellation
   */
  async deleteSession(path: string): Promise<readonly SessionListItem[]> {
    return this.#openRequest(
      "sessionResults",
      (requestId) => ({
        kind: "deleteSession",
        requestId,
        path,
      }),
      false,
    ).promise;
  }

  /**
   * Routes a correlated host reply to its matching local request.
   *
   * @param message the incoming host message
   * @returns nothing
   */
  handleMessage(message: ConversationMessage): void {
    // Decode only the reply payload belonging to each query kind.
    switch (message.kind) {
      case "requestFailed": {
        this.#reject(message.requestId, new Error("Host request failed."), false);
        return;
      }
      case "mentionResults": {
        this.#resolve(message.requestId, message.kind, {
          paths: message.paths,
          maxResults: message.maxResults,
        });
        return;
      }
      case "mentionPathResults": {
        this.#resolve(message.requestId, message.kind, message.paths);
        return;
      }
      case "issueResults": {
        const catalog = { repo: message.repo, issues: message.issues, warning: message.warning };
        // Later pages extend only a first page that settled a live request.
        const list = this.#issueLists.get(message.requestId);
        if (list && this.#pending.get(message.requestId)?.replyKind === "issueResults") {
          list.catalog = catalog;
        }
        this.#resolve(message.requestId, message.kind, catalog);
        return;
      }
      case "issuePage": {
        // Append the older page and hand the caller the whole list.
        const list = this.#issueLists.get(message.requestId);
        if (list?.catalog) {
          list.catalog = { ...list.catalog, issues: [...list.catalog.issues, ...message.issues] };
          list.onUpdate(list.catalog);
        }
        return;
      }
      case "modelResults": {
        this.#resolve(message.requestId, message.kind, message.models);
        return;
      }
      case "sessionStats": {
        this.#resolve(message.requestId, message.kind, message.stats);
        return;
      }
      case "contextBreakdown": {
        this.#resolve(message.requestId, message.kind, message.breakdown);
        return;
      }
      case "sessionResults": {
        this.#resolve(message.requestId, message.kind, message.sessions);
        return;
      }
      case "sessionTreeResult": {
        this.#resolve(message.requestId, message.kind, message.tree);
        return;
      }
      case "btwStarted":
      case "goalBudgetSet": {
        this.#resolve(message.requestId, message.kind, undefined);
        return;
      }
      default: {
        return;
      }
    }
  }

  /**
   * Rejects outstanding local waits without retiring this owner.
   *
   * @param keepPathChecks keeps file checks, which the host answers without the CLI
   * @returns nothing
   */
  reset(keepPathChecks = false): void {
    // Retire every waiter, cancel any outstanding workspace discovery and stop every issue scan.
    for (const requestId of [...this.#issueLists.keys()]) {
      this.#cancelIssueScan(requestId);
    }
    for (const [requestId, pending] of this.#pending) {
      if (keepPathChecks && pending.replyKind === "mentionPathResults") {
        continue;
      }
      this.#reject(requestId, this.#abortError(), true);
    }
  }

  /**
   * Rejects outstanding waits and prevents future host requests.
   *
   * @returns nothing
   */
  dispose(): void {
    // Prevent new requests before releasing existing ones.
    this.#disposed = true;
    this.reset();
  }

  /**
   * Creates and sends one typed query request.
   *
   * @param replyKind the host reply kind that may settle this request
   * @param createIntent builds the correlated outbound intent
   * @param hasDeadline whether the wait ends locally after the deadline
   * @returns the request identifier and its typed result promise
   */
  #openRequest<ReplyKind extends QueryReplyKind>(
    replyKind: ReplyKind,
    createIntent: (requestId: string) => ConversationIntent,
    hasDeadline = true,
  ): StartedRequest<QueryResultByReplyKind[ReplyKind]> {
    // Retired owners cannot start work on an obsolete host connection.
    const requestId = crypto.randomUUID();
    if (this.#disposed) {
      return { requestId, promise: Promise.reject(this.#abortError()) };
    }

    // Register the pending reply and its deadline before sending the intent.
    let resolve!: (result: QueryResultByReplyKind[ReplyKind]) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<QueryResultByReplyKind[ReplyKind]>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const timer = hasDeadline
      ? setTimeout(() => {
          this.#reject(
            requestId,
            new DOMException("Host request timed out.", "TimeoutError"),
            true,
          );
        }, this.deadlineMs)
      : undefined;
    const pending: PendingQuery = {
      replyKind,
      resolve: (result) => {
        resolve(result as QueryResultByReplyKind[ReplyKind]);
      },
      reject,
      timer,
    };

    // Register before sending so even an immediate reply can be matched.
    this.#pending.set(requestId, pending);

    // A synchronous send failure must release the same resources as a timeout.
    try {
      this.sendIntent(createIntent(requestId));
    } catch (error) {
      this.#reject(requestId, error, false);
    }

    return { requestId, promise };
  }

  /**
   * Resolves the request only when the reply has the expected kind.
   *
   * @param requestId the correlated outbound request identifier
   * @param replyKind the incoming host reply kind
   * @param result the typed result carried by the reply
   * @returns nothing
   */
  #resolve<ReplyKind extends QueryReplyKind>(
    requestId: string,
    replyKind: ReplyKind,
    result: QueryResultByReplyKind[ReplyKind],
  ): void {
    // A reply of the wrong kind must not consume a valid pending request.
    const pending = this.#pending.get(requestId);
    if (!pending || pending.replyKind !== replyKind) {
      return;
    }

    // Release the timer before resolving the caller.
    const settled = this.#take(requestId);
    if (!settled) {
      return;
    }

    settled.resolve(result);
  }

  /**
   * Rejects one request and optionally cancels its host-side work.
   *
   * @param requestId the correlated outbound request identifier
   * @param reason the terminal local failure
   * @param cancelHost whether to best-effort cancel mention discovery or the issue scan
   * @returns nothing
   */
  #reject(requestId: string, reason: unknown, cancelHost: boolean): void {
    // Remove the request before cancellation or notification can re-enter.
    const pending = this.#take(requestId);
    if (!pending) {
      return;
    }

    if (cancelHost && pending.replyKind === "mentionResults") {
      this.#sendCancel({ kind: "cancelMentionRequest", requestId });
    }
    if (cancelHost && pending.replyKind === "issueResults") {
      this.#cancelIssueScan(requestId);
    }
    pending.reject(reason);
  }

  /**
   * Removes a pending request before it settles.
   *
   * @param requestId the correlated outbound request identifier
   * @returns the removed request, if it was still pending
   */
  #take(requestId: string): PendingQuery | undefined {
    // Remove the timer and map entry together on every settlement path.
    const pending = this.#pending.get(requestId);
    if (!pending) {
      return undefined;
    }

    this.#pending.delete(requestId);
    clearTimeout(pending.timer);

    return pending;
  }

  /**
   * Stops an issue scan: later pages are dropped here and the host stops fetching them.
   *
   * @param requestId the correlated issue request identifier
   * @returns nothing
   */
  #cancelIssueScan(requestId: string): void {
    if (this.#issueLists.delete(requestId)) {
      this.#sendCancel({ kind: "cancelIssueRequest", requestId });
    }
  }

  /**
   * Requests cancellation without allowing a broken channel to replace the local terminal error.
   *
   * @param intent the cancellation intent for one host request
   * @returns nothing
   */
  #sendCancel(intent: Extract<ConversationIntent, { kind: `cancel${string}Request` }>): void {
    // Host cancellation is advisory and must not prevent local cleanup.
    try {
      this.sendIntent(intent);
    } catch {
      // The local waiter is already settled, so cancellation can only be best effort.
    }
  }

  /**
   * Creates the local cancellation error used for abandoned waits.
   *
   * @returns an AbortError
   */
  #abortError(): DOMException {
    return new DOMException("Host request was cancelled.", "AbortError");
  }
}
