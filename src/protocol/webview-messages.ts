// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ImageContent } from "@oh-my-pi/pi-wire";
import type { DroppedFile } from "./dropped-files";
import type { HostDelta, HostSnapshot, PendingForm, PendingFormPayload } from "./host-state";
import type { ContextCategoryBreakdown, ModelPickerRole } from "./omp";
import type { ThinkingLevelSetting } from "./thinking";
/**
 * One piece of editor context pushed from a command (`omp.addFileToChat`/
 * `omp.addSelectionToChat`) onto the next prompt. The composer consumes
 * these into inline @-mention text.
 */
export type ContextChipPush =
  | {
      // Chip containing one opened file.
      kind: "openedFile";
      // Path of the opened file.
      path: string;
    }
  | {
      // Chip containing a selected line range.
      kind: "selection";
      // Path of the selected file.
      path: string;
      // First selected line.
      startLine: number;
      // Last selected line.
      endLine: number;
    };

/**
 * Workspace paths loaded for one open file palette and its display limit.
 */
export interface MentionCatalog {
  // Workspace paths available for mention completion.
  readonly paths: readonly string[];
  // Maximum number of paths the webview should display.
  readonly maxResults: number;
}

/**
 * One open GitHub issue or pull request offered by the `#` palette.
 */
export interface IssueSummary {
  // Issue or pull request number.
  readonly number: number;
  // Issue or pull request title.
  readonly title: string;
  // Whether the entry is a pull request rather than an issue.
  readonly isPullRequest: boolean;
  // Whether the entry is a draft pull request.
  readonly isDraft: boolean;
}

/**
 * Open issues and pull requests of the workspace's GitHub repository, loaded for one `#` palette.
 */
export interface IssueCatalog {
  // Repository as `owner/repo`; empty when no GitHub repository was found.
  readonly repo: string;
  // Open issues and pull requests, newest first.
  readonly issues: readonly IssueSummary[];
  // Why the list is unavailable, shown in place of the entries.
  readonly warning?: string;
}

/**
 * Extension-owned display preferences applied to the chat transcript.
 */
export interface WebviewDisplaySettings {
  // Whether transcript spacing is roomier or denser.
  transcriptDensity: "comfortable" | "compact";
  // Order of workers in the Subagents list.
  subagentSortOrder: "newestFirst" | "oldestFirst" | "alphabetical";
  // Whether readable thinking disclosures start closed.
  collapseThinking: boolean;
  // Lines a collapsed thinking block shows, or null when thinking never collapses.
  thinkingPreviewLines: number | null;
  // Whether running tool output grows past its collapsed preview until the tool finishes.
  autoExpandToolOutput: boolean;
  // Lines a collapsed tool output preview shows, or null when tool output never collapses.
  toolOutputPreviewLines: number | null;
  // Lines a collapsed tool input preview shows, or null when tool input never collapses.
  toolInputPreviewLines: number | null;
  // Whether the status line above the message box shows.
  showStatusLine: boolean;
  // Whether the start screen of a new session shows the tips carousel.
  showTips: boolean;
  // Whether the message box offers the microphone button and the dictation shortcut.
  showDictation: boolean;
}

/**
 * One TextMate rule of the active editor color theme, as the theme file declares it.
 */
export interface SyntaxTokenRule {
  // Scope selectors the rule colors; a rule without scopes sets the defaults.
  scope?: string | string[];
  // Foreground color and font style applied to matching tokens.
  settings: { foreground?: string; fontStyle?: string };
}

/**
 * The syntax colors of the active editor theme, so code renders like it does in the editor.
 */
export interface EditorSyntaxTheme {
  // Whether the theme is light or dark, which picks the bundled colors when no rules were read.
  type: "light" | "dark";
  // Editor text color for tokens that no rule colors.
  foreground?: string;
  // Token rules in theme order, or undefined when the theme file could not be read.
  tokenColors?: readonly SyntaxTokenRule[];
}

/**
 * A conversation leaf or a binary split in a tab's pane tree.
 */
export type Pane =
  | {
      // Discriminator for a pane that shows one conversation.
      kind: "conversation";
      // Conversation the pane shows.
      conversationId: string;
    }
  | {
      // Discriminator for a pane divided in two.
      kind: "split";
      // Host-made identity of the split, which a resize names.
      id: string;
      // Whether the second pane sits to the right of the first or below it.
      direction: "right" | "down";
      // Share of the split the first pane takes.
      ratio: number;
      // Left or top side.
      first: Pane;
      // Right or bottom side.
      second: Pane;
    };

/**
 * One tab of the chat view.
 */
export interface Tab {
  // Host-made identity of the tab, distinct from its conversations.
  readonly id: string;
  // What the tab shows.
  readonly root: Pane;
  // Conversation last focused in this tab.
  readonly focusedConversationId: string;
}

/**
 * What is on screen: the tabs in order and the shown one.
 */
export interface Layout {
  // Tabs in display order.
  readonly tabs: readonly Tab[];
  // Identifier of the shown tab.
  readonly selectedTabId: string;
}

/**
 * Host → webview. Window-level messages plus the envelope that carries one
 * conversation's messages.
 */
export type HostMessage =
  | {
      // Updated extension-owned display preferences.
      kind: "settings";
      // Current display preferences for the open webview.
      settings: WebviewDisplaySettings;
    }
  | {
      // When the start screen may invite the user to star the project.
      kind: "starCard";
      // Time in milliseconds since the epoch, or null when the card never shows again.
      dueAt: number | null;
    }
  | {
      // Syntax colors of the active editor theme.
      kind: "syntaxTheme";
      // Theme the webview highlights code with.
      theme: EditorSyntaxTheme;
    }
  | {
      // Tabs and the shown one.
      kind: "layout";
      // Current layout.
      layout: Layout;
    }
  | {
      // One conversation's message.
      kind: "conversation";
      // Conversation the message is for.
      conversationId: string;
      // The message itself.
      message: WebviewConversationMessage;
    };

/** Conversation message as delivered to the webview, without host-clock deadlines. */
export type WebviewConversationMessage = ConversationMessage<PendingFormPayload>;

/**
 * A conversation's messages. A snapshot is always complete; deltas are always incremental.
 */
export type ConversationMessage<Form extends PendingForm = PendingForm> =
  | {
      // Complete state snapshot.
      kind: "snapshot";
      // State used to rebuild the webview.
      state: HostSnapshot<Form>;
    }
  | {
      // Incremental state update.
      kind: "delta";
      // Changed state slice.
      delta: HostDelta<Form>;
    }
  | {
      // Settlement of an optimistic prompt echo.
      kind: "promptSettled";
      // Local echo identifier to retire.
      echoId: string;
    }
  | ({
      // Mention catalog reply.
      kind: "mentionResults";
      // Identifier of the originating request.
      requestId: string;
    } & MentionCatalog)
  | ({
      // Issue catalog reply.
      kind: "issueResults";
      // Identifier of the originating request.
      requestId: string;
    } & IssueCatalog)
  | {
      // Later page of an issue catalog, older than every entry sent before it.
      kind: "issuePage";
      // Identifier of the originating request.
      requestId: string;
      // Open issues and pull requests of this page, newest first.
      issues: readonly IssueSummary[];
    }
  | {
      // Session tree reply.
      kind: "sessionTreeResult";
      // Identifier of the originating request.
      requestId: string;
      // Projection of the session's user messages.
      tree: SessionTree;
    }
  | {
      // File paths the host confirmed or saved, or the user picked.
      kind: "mentionPathResults";
      // Identifier of the originating request.
      requestId: string;
      // Original references that name a file, or the paths of the picked or saved files.
      paths: readonly string[];
    }
  | {
      // Model catalog reply.
      kind: "modelResults";
      // Identifier of the originating request.
      requestId: string;
      // Models available for selection.
      models: readonly ModelSummary[];
    }
  | {
      // Session statistics reply.
      kind: "sessionStats";
      // Identifier of the originating request.
      requestId: string;
      // Statistics displayed in the context popup.
      stats: SessionStatsSummary;
    }
  | {
      // Context breakdown reply.
      kind: "contextBreakdown";
      // Identifier of the originating request.
      requestId: string;
      // What fills the context window, with the size and the used tokens the split belongs to.
      breakdown: ContextCategoryBreakdown;
    }
  | {
      // Session list reply.
      kind: "sessionResults";
      // Identifier of the originating request.
      requestId: string;
      // Sessions available for selection.
      sessions: readonly SessionListItem[];
    }
  | {
      // The side question was accepted; a new topic's popup is already open.
      kind: "btwStarted";
      // Identifier of the originating request.
      requestId: string;
    }
  | {
      // omp took the new token budget of the goal.
      kind: "goalBudgetSet";
      // Identifier of the originating request.
      requestId: string;
    }
  | {
      // Failure of a result request without exposing host error details.
      kind: "requestFailed";
      // Identifier of the originating request.
      requestId: string;
    }
  | {
      // Request focus for the message composer.
      kind: "focusComposer";
    }
  | {
      // Reveals the view and focuses a pending request or the composer.
      kind: "reveal";
      // Identifier of the request to focus, when it still exists.
      requestId?: string;
    }
  | {
      // Start or stop a dictation from a keyboard shortcut.
      kind: "dictationShortcut";
    }
  | {
      // Add editor context to the local draft.
      kind: "addContextChip";
      // Editor context to append.
      chip: ContextChipPush;
    };

/**
 * Webview → host. Window-level intents plus the envelope that carries one
 * conversation's intents; intents never mutate state.
 */
export type WebviewIntent =
  | {
      // Indicates that the webview listener is ready.
      kind: "webviewReady";
    }
  | {
      // Indicates that the page is unloading and will report ready again after a reload.
      kind: "pageUnloading";
    }
  | {
      // Synchronizes focus with the entire webview, independently of the composer.
      kind: "setChatFocus";
      // Whether the webview document has focus.
      focused: boolean;
    }
  | {
      // Asks for the syntax colors of the theme the page is styled with, including a previewed one.
      kind: "syntaxThemeRequest";
      // The theme's settings id, as VS Code reports it to the page.
      themeId: string;
    }
  | {
      // Asks to close a tab and its conversation.
      kind: "closeTab";
      // Identifier of the tab to close.
      tabId: string;
    }
  | {
      // Asks to show a tab.
      kind: "selectTab";
      // Identifier of the tab to show.
      tabId: string;
    }
  | {
      // Saves where a split divides its panes.
      kind: "resizePane";
      // Identifier of the tab that holds the split.
      tabId: string;
      // Identifier of the split.
      splitId: string;
      // Share of the split the first pane takes.
      ratio: number;
    }
  | {
      // One conversation's intent.
      kind: "conversation";
      // Conversation the intent is for.
      conversationId: string;
      // The intent itself.
      intent: ConversationIntent;
    };

/**
 * Webview → host, for one conversation. Wrapped in the conversation envelope on the wire.
 */
export type ConversationIntent =
  | {
      // Asks to stop showing tips, by turning off their setting.
      kind: "dismissTips";
    }
  | {
      // Asks the host to open the project's GitHub page and mark the star card answered once opened.
      kind: "openStarPage";
    }
  | {
      // Asks to show the star card again in a month.
      kind: "snoozeStarCard";
    }
  | {
      // Reports that the user closed the star card.
      kind: "dismissStarCard";
    }
  | {
      // Reports deliberate focus within this conversation's pane.
      kind: "focusPane";
    }
  | {
      // Synchronizes focus with the message input.
      kind: "setChatInputFocus";
      // Whether the message input has focus.
      focused: boolean;
    }
  | {
      // Submits a prompt.
      kind: "prompt";
      // Prompt text.
      text: string;
      // Images attached to the prompt.
      images?: ImageContent[];
      // Identifier of the local optimistic echo.
      echoId?: string;
      // Whether to steer the running turn immediately.
      steer?: boolean;
    }
  | {
      // Removes a queued prompt.
      kind: "removeQueuedPrompt";
      // Identifier of the queued prompt.
      id: string;
    }
  | {
      // Delivers a queued prompt immediately.
      kind: "steerQueuedPrompt";
      // Identifier of the queued prompt.
      id: string;
      // Identifier of its local optimistic echo.
      echoId?: string;
    }
  | {
      // Aborts the current turn.
      kind: "abort";
      // Subagent path the webview showed when the user stopped; empty for the main chat.
      path: readonly string[];
    }
  | {
      // Answers an approval with one of its offered options.
      kind: "answerApproval";
      // Identifier of the approval request.
      requestId: string;
      // Exact option label the user picked.
      value: string;
    }
  | {
      // Dismisses an approval without picking any of its options.
      kind: "answerApproval";
      // Identifier of the approval request.
      requestId: string;
      // Indicates that the user dismissed the approval.
      cancelled: true;
    }
  | {
      // Submits answers to an HTML form request.
      kind: "answerForm";
      // Identifier of the form request.
      requestId: string;
      // One answer per pending form field, in the same order.
      answers: FormFieldAnswer[];
    }
  | {
      // Cancels an HTML form request.
      kind: "answerForm";
      // Identifier of the form request.
      requestId: string;
      // Indicates that the whole form was cancelled.
      cancelled: true;
    }
  | {
      // Answers a generic extension request.
      kind: "answerGenericRequest";
      // Identifier of the request.
      requestId: string;
      // Selected or entered value.
      value?: string;
      // Confirmation result for confirm requests.
      confirmed?: boolean;
      // Whether the request was dismissed.
      cancelled?: boolean;
    }
  | {
      // Opens a source file.
      kind: "openFile";
      // Path of the file to open.
      path: string;
      // Optional line to reveal.
      line?: number;
    }
  | {
      // Opens a tool call's captured input or output.
      kind: "openToolOutput";
      // Identifier of the tool call.
      toolCallId: string;
      // Which side of the call to open.
      section: "input" | "output";
      // Subagent path of the transcript that shows the call; empty for the main chat.
      path: readonly string[];
    }
  | {
      // Opens the content of a skill in the context of the transcript on screen.
      kind: "openSkill";
      // Name of the skill, as the host listed it.
      name: string;
      // Subagent path of the transcript that lists the skill; empty for the main chat.
      path: readonly string[];
    }
  | {
      // Requests mention candidates.
      kind: "requestMentions";
      // Identifier for matching the reply.
      requestId: string;
    }
  | {
      // Cancels a mention candidate request.
      kind: "cancelMentionRequest";
      // Identifier of the request to cancel.
      requestId: string;
    }
  | {
      // Requests open GitHub issues and pull requests.
      kind: "requestIssues";
      // Identifier for matching the reply.
      requestId: string;
    }
  | {
      // Stops loading later pages of an issue request.
      kind: "cancelIssueRequest";
      // Identifier of the request to cancel.
      requestId: string;
    }
  | {
      // Requests the tree of the session's user messages.
      kind: "requestSessionTree";
      // Identifier for matching the reply.
      requestId: string;
    }
  | {
      // Asks which mention references name files.
      kind: "validateMentionPaths";
      // Identifier for matching the reply.
      requestId: string;
      // Working-folder-relative or absolute references to check.
      paths: string[];
    }
  | {
      // Opens the native file picker; the reply lists the picked paths, empty when cancelled.
      kind: "pickFiles";
      // Identifier for matching the reply.
      requestId: string;
    }
  | {
      // Saves copies of dropped files with the session; the reply lists the path of each copy.
      kind: "saveDroppedFiles";
      // Identifier for matching the reply.
      requestId: string;
      // Session on screen when the user sent the message; the host saves nothing for another one.
      sessionId: string;
      // The dropped files, whose own paths the webview never learns.
      files: readonly DroppedFile[];
    }
  | {
      // Runs an extension-owned host command.
      kind: "runHostCommand";
      // Host command to run.
      command: HostCommandName;
      // Focus instructions typed after `/handoff`, passed to the handoff unchanged.
      focus?: string;
    }
  | {
      // Sets the session thinking level.
      kind: "setThinkingLevel";
      // Requested thinking level.
      level: ThinkingLevelSetting;
    }
  | {
      // Moves the session thinking level to the CLI's next selector.
      kind: "cycleThinkingLevel";
    }
  | {
      // Reads omp's session state again, for a view that shows state omp changes without telling.
      kind: "refreshSessionState";
    }
  | {
      // Turns loop mode on. It names the wanted state, because omp's own `/loop` also turns a loop off.
      kind: "enableLoop";
    }
  | {
      // Pauses every agent of the conversation at its next step, or lets them continue.
      kind: "setPaused";
      paused: boolean;
    }
  | {
      // Acts on the session's goal; a new goal starts through a `/goal` prompt instead.
      kind: "goal";
      // `continue` runs another turn of a goal that waits; the others change its state.
      op: "continue" | "pause" | "resume" | "drop";
    }
  | {
      // Changes the token budget of one goal, and nothing once another goal replaced it.
      kind: "goal";
      op: "budget";
      // Identifier for matching the reply, which tells whether omp took the budget.
      requestId: string;
      goalId: string;
      // Absent removes the limit.
      tokenBudget?: number;
    }
  | {
      // Requests selectable models.
      kind: "requestModels";
      // Identifier for matching the reply.
      requestId: string;
    }
  | {
      // Requests session statistics.
      kind: "requestSessionStats";
      // Identifier for matching the reply.
      requestId: string;
    }
  | {
      // Requests what fills the context window.
      kind: "requestContextBreakdown";
      // Identifier for matching the reply.
      requestId: string;
    }
  | {
      // Requests selectable sessions.
      kind: "requestSessions";
      // Identifier for matching the reply.
      requestId: string;
    }
  | {
      // Relaunches omp in a clean session on the host or in a container; refused once the session is not clean.
      kind: "setContainerMode";
      // Whether the tab runs omp in a container.
      enabled: boolean;
    }
  | {
      // Switches to a session.
      kind: "switchSession";
      // Filesystem path of the session.
      path: string;
    }
  | {
      // Opens a session in a new last tab, which is started and selected.
      kind: "openSessionInNewTab";
      // Filesystem path of the session.
      path: string;
    }
  | {
      // Asks to delete a saved session from disk after the user confirms; the reply is the new list.
      kind: "deleteSession";
      // Identifier for matching the reply.
      requestId: string;
      // Filesystem path of the session.
      path: string;
    }
  | {
      // Rewinds the conversation to an earlier user message and restores it as a draft.
      kind: "rewindToMessage";
      // Session the selected message belongs to.
      sessionId: string;
      // Display id of the selected user message; the host resolves its CLI identity.
      displayId: string;
    }
  | {
      // Moves to an entry of the session tree and restores a user message as a draft.
      kind: "navigateTree";
      // Session the entry belongs to.
      sessionId: string;
      // Opaque node id taken from a session tree reply; the host verifies it.
      entryId: string;
    }
  | {
      // Shows or hides the history a compaction or handoff replaced.
      kind: "setHistoryExpanded";
      // Whether the earlier history is shown.
      expanded: boolean;
    }
  | {
      // Confirms that a restored draft reached the composer.
      kind: "composerRestoreApplied";
      // Session the restoration was published for.
      sessionId: string;
      // Identifier of the applied restoration.
      id: string;
    }
  | {
      // Renames the active session.
      kind: "renameSession";
      // New session title.
      title: string;
    }
  | {
      // Selects a model.
      kind: "setModel";
      // Provider serving the model.
      provider: string;
      // Provider-specific model identifier.
      modelId: string;
      // Thinking level to use with the model; without it omp keeps the session's level.
      thinkingLevel?: ThinkingLevelSetting;
    }
  | {
      // Switches to a model preset via omp's /modelpreset switch command.
      kind: "setModelPreset";
      // The preset name to switch to.
      preset: string;
    }
  | {
      // Shows a subagent's transcript one level below the one on screen.
      kind: "openSubagent";
      // Registry id of the subagent to open.
      id: string;
      // Subagent path the webview showed when the user opened it.
      path: readonly string[];
      // Conversation revision the webview showed when the user opened it.
      revision: number;
    }
  | {
      // Leaves the subagent view one level up, or back to the main chat.
      kind: "closeSubagent";
      // Whether to return straight to the main chat.
      all?: boolean;
      // Subagent path the webview showed when the user went back.
      path: readonly string[];
      // Conversation revision the webview showed when the user went back.
      revision: number;
    }
  | {
      // Sends a message to the running subagent on screen.
      kind: "steerSubagent";
      // Message text, sent as typed.
      text: string;
      // Subagent path the webview showed when the user sent the message.
      path: readonly string[];
    }
  | {
      // Stops the running subagent on screen.
      kind: "cancelSubagent";
      // Subagent path the webview showed when the user stopped it.
      path: readonly string[];
    }
  | {
      // Asks a side question, in a new topic or as a follow-up in an existing one.
      kind: "btw";
      // Identifier for matching the reply.
      requestId: string;
      // Question text, sent as typed.
      question: string;
      // Topic to continue; absent for a new topic.
      recordId?: string;
      // Session the composer showed when the user sent the question.
      sessionId: string;
      // Conversation revision the composer showed when the user sent the question.
      revision: number;
    }
  | {
      // Sends the steering prompt a side answer drafted to the main agent, and closes its topic.
      kind: "sendBtwPrompt";
      // Topic whose popup showed the prompt.
      recordId: string;
      // Index of the turn that drafted it: 0 for the opening question.
      turn: number;
      // Session the popup showed when the user clicked.
      sessionId: string;
      // Conversation revision the popup showed when the user clicked.
      revision: number;
    }
  | {
      // Stops the running side question of a topic.
      kind: "btwCancel";
      // Topic whose running question to stop.
      recordId: string;
    }
  | {
      // Opens the popup of a side-question topic, or closes the open one.
      kind: "setBtwOpenTopic";
      // Topic to open; absent to close the popup.
      recordId?: string;
    }
  | {
      // Asks omp to start recording a dictation into the empty draft.
      kind: "startDictation";
    }
  | {
      // Stops the dictation capture, or cancels it while omp is still starting.
      kind: "stopDictation";
    }
  | {
      // Reports that the composer took the final text of an ended capture.
      kind: "dictationApplied";
      // The capture whose text the composer took.
      captureId: string;
    };

/**
 * The user's raw answer to one form field. The host turns it into form data.
 */
export type FormFieldAnswer =
  | {
      // Answers a choice field.
      kind: "choice";
      // Indices of the checked options.
      checked: number[];
      // Text of the "Other" answer, when the user wrote one.
      other?: string;
    }
  | {
      // Answers a text field.
      kind: "text";
      // The text as typed.
      text: string;
    };

/**
 * The filesystem-backed session data rendered by the session popover.
 */
export interface SessionListItem {
  // Filesystem path used to select the session.
  readonly path: string;
  // Session title, when one has been assigned.
  readonly title?: string;
  // First line of the first user message, when the session has one.
  readonly firstMessage?: string;
  // ISO timestamp of the session's last modification.
  readonly modifiedAt?: string;
}

/**
 * One user message in the session tree shown by the branch pickers.
 */
export interface SessionTreeNode {
  // CLI entry id of the user message; opaque to the webview.
  readonly id: string;
  // Id of the nearest user-message ancestor, or null for a first message.
  readonly parentId: string | null;
  // First non-empty line of the message, at most 200 characters.
  readonly text: string;
  // Label the user set on this message, if any.
  readonly label?: string;
  // Whether the message is on the path from the root to the active leaf.
  readonly onActivePath: boolean;
  // Entry to navigate to for "go to the end of this branch": the newest entry below this message.
  // Absent when that entry is an answer to a question, which omp reopens only in its terminal.
  readonly tip?: string;
}

/**
 * The user messages of a session with their branch structure.
 */
export interface SessionTree {
  // Session the tree was read from.
  readonly sessionId: string;
  // User messages in append order.
  readonly nodes: readonly SessionTreeNode[];
}

/**
 * What the model popover and the model hover card need from a catalog
 * entry, narrowed from the ~40-field catalog `Model` (which carries
 * provider routing internals a webview must not depend on).
 * The thinking levels and roles come from omp's own model picker.
 */
export interface ModelSummary {
  // Catalog identifier used to select the model.
  readonly id: string;
  // Human-readable model name.
  readonly name: string;
  // Provider that serves the model.
  readonly provider: string;
  // Maximum context size, or null when unknown.
  readonly contextWindow: number | null;
  // Whether the model supports reasoning.
  readonly reasoning: boolean;
  // Input and output token prices.
  readonly cost: {
    // Price per input token.
    readonly input: number;
    // Price per output token.
    readonly output: number;
  };
  // Thinking levels omp offers for the model, Auto included; absent when it has none.
  readonly thinkingLevels?: readonly string[];
  // The session's thinking level as this model would run it.
  readonly thinkingLevel?: string;
  // Roles omp gives the model, built-in ones first; absent when it holds none.
  readonly roles?: readonly ModelPickerRole[];
}

/**
 * Commands the webview may ask the host to run. Kept as a closed union so
 * adding one is a deliberate protocol change.
 */
export type HostCommandName =
  | "newTab"
  | "splitRight"
  | "splitDown"
  | "closePane"
  | "newSession"
  | "clearContext"
  | "forkSession"
  | "deleteSession"
  | "pickModel"
  | "pickThinkingLevel"
  | "compact"
  | "handoff"
  | "restartCli"
  | "openSettings"
  | "showLogs"
  | "showHotkeys";

/**
 * The subset of omp's SessionStats the context stats popup renders —
 * mirrored from the RPC type, minus sessionFile/sessionId/premiumRequests/
 * contextUsage (the context meter already has it via the snapshot).
 */
export interface SessionStatsSummary {
  // Number of user messages in the session.
  userMessages: number;
  // Number of assistant messages in the session.
  assistantMessages: number;
  // Number of tool calls in the session.
  toolCalls: number;
  // Total number of transcript messages.
  totalMessages: number;
  // Token usage grouped by billing category.
  tokens: {
    // Input tokens sent to the model.
    input: number;
    // Output tokens generated by the model.
    output: number;
    // Reasoning tokens generated by the model.
    reasoning: number;
    // Tokens read from the provider cache.
    cacheRead: number;
    // Tokens written to the provider cache.
    cacheWrite: number;
    // Total tokens across all categories.
    total: number;
  };
  // Total cost reported for the session.
  cost: number;
  // AI credits the provider reported, in billionths of a credit; absent when it reports none.
  aiu?: {
    // Reported charge in billionths of an AI credit.
    nano: number;
    // Calls whose charge never arrived; above zero, `nano` is a lower bound.
    unknownCalls: number;
  };
  // Calls whose provider reported no token counts; above zero, the token and cost totals are incomplete.
  tokensMissingCalls?: number;
}
