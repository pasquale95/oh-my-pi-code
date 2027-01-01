// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ContainerDetails } from "./container";
import type {
  BtwTopic,
  CompactionBoundaries,
  FormBlock,
  FormField,
  ImageContent,
  RpcAvailableSlashCommand,
  RpcSessionState,
  SessionEntry,
  WireMessage,
} from "./omp";

/**
 * The slash-command modes this host can switch and track, each reported by a
 * `get_state` field. A loop has more states than on and off; here it counts as on
 * until it ends. A goal needs an objective, so it has its own dock control instead
 * of a switch. `/vibe` also exists in omp but is TUI-only and unreachable over this
 * extension's RPC channel. `/vision` has three states (on/off/auto), not a boolean,
 * so it is excluded too.
 */
export type ModeToggleId = "plan" | "advisor" | "fast" | "extendedContext" | "computer" | "loop";

/**
 * What a transcript notice the extension adds outside the conversation
 * reports: a slash command's reply, a failure the extension itself saw, or a
 * notification from omp or one of its plugins. Notifications keep omp's level
 * so warnings and errors stand out as they do in the terminal.
 */
export interface NoticeDetails {
  // Source of the notice, which picks the card's label.
  readonly kind: "command" | "error" | "notification";
  // The notification level; absent for every other kind.
  readonly level?: "info" | "warning" | "error";
}

/**
 * The loop change a transcript divider announces.
 */
export type LoopMarkDetails =
  | { readonly change: "paused" }
  | {
      // omp counted a repetition and sends the loop prompt again.
      readonly change: "repeated";
      // Number of this repetition, counted from 1.
      readonly run: number;
      // Repetitions the loop allows; absent without a count limit.
      readonly total?: number;
    };

/**
 * The goal change a transcript divider announces.
 */
export interface GoalMarkDetails {
  // What happened to the goal.
  readonly change: "started" | "paused" | "resumed" | "budgetReached" | "completed" | "dropped";
}

/**
 * A divider the extension adds to the transcript where a loop or a goal changed.
 */
export type ModeMark =
  | { readonly customType: "loop"; readonly details: LoopMarkDetails }
  | { readonly customType: "goal"; readonly details: GoalMarkDetails };

/**
 * One field of a pending form, shown as one tab of the question card.
 */
export interface PendingFormField {
  // Question text, from the field's legend, the text before it or its label.
  readonly question: string;
  // Content shown above the field. Images carry only `data:` URLs; an inline SVG arrives as such an image.
  readonly context: readonly Exclude<FormBlock, { kind: "field" | "svg" }>[];
  // Content shown below the question and above its answers, such as a deck card's details.
  readonly details?: PendingFormField["context"];
  // The control as omp parsed it, including its options, defaults and limits.
  readonly field: FormField;
  // Why the host rejected the last submitted answer for this field.
  readonly error?: string;
}

/**
 * A complete HTML form request, such as the ask tool's questions. Draft answers
 * belong to the webview; the host keeps the parsed form to check and send them.
 */
export interface PendingForm {
  // Native extension request identifier for the reply.
  readonly requestId: string;
  // Answerable fields in form order.
  readonly fields: readonly PendingFormField[];
  // Content shown above every question, such as a deck's shared instructions; sent once for the form.
  readonly intro?: PendingFormField["context"];
  // Deadline on the local process's monotonic clock, never sent over the bridge.
  readonly deadlineMs?: number;
}

/** A pending form on the bridge, where only a duration can cross clock boundaries. */
export interface PendingFormPayload extends Omit<PendingForm, "deadlineMs"> {
  // Time left when the host posted the form, absent for untimed forms.
  readonly remainingMs?: number;
}

/**
 * A raw select/confirm/input/editor request rendered verbatim by the
 * request list, independently of forms and tool approvals.
 */
export type PendingGenericRequest =
  /**
   * Pick one of a fixed list of options.
   */
  | {
      // Request variant rendered as a fixed option list.
      readonly method: "select";
      // Identifier used to send the response.
      readonly requestId: string;
      // Title displayed above the request.
      readonly title: string;
      // Strings the user may choose from.
      readonly options: readonly string[];
      // Extra text for each option, in the order of the options.
      readonly optionDetails?: readonly { readonly description?: string }[];
    }
  /**
   * Yes/no confirmation of a message.
   */
  | {
      // Request variant rendered as a confirmation.
      readonly method: "confirm";
      // Identifier used to send the response.
      readonly requestId: string;
      // Title displayed above the request.
      readonly title: string;
      // Message the user is asked to confirm.
      readonly message: string;
    }
  /**
   * Single-line free-text answer.
   */
  | {
      // Request variant rendered as a single-line input.
      readonly method: "input";
      // Identifier used to send the response.
      readonly requestId: string;
      // Title displayed above the request.
      readonly title: string;
      // Hint displayed in the empty input.
      readonly placeholder?: string;
    }
  /**
   * Multi-line free-text answer, optionally prefilled.
   */
  | {
      // Request variant rendered as a multi-line editor.
      readonly method: "editor";
      // Identifier used to send the response.
      readonly requestId: string;
      // Title displayed above the request.
      readonly title: string;
      // Initial editor content, when omp supplies it.
      readonly prefill?: string;
    };

/**
 * A tool call that has started and not yet ended, as seen by the webview.
 * Mirrors session/transcript-store.ts's ActiveTool — duplicated here rather
 * than imported because protocol/ must not depend on session/.
 */
export interface ActiveToolSnapshot {
  // Identifier shared with the eventual transcript result.
  readonly toolCallId: string;
  // Name of the invoked tool.
  readonly name: string;
  // Arguments supplied to the tool.
  readonly args: unknown;
  // Latest partial output emitted by the tool.
  readonly partialResult?: unknown;
}

/**
 * One task subagent, keyed by its stable registry id. Terminal states remain
 * in this snapshot so the parent Task card records every spawned worker.
 */
export interface SubagentSnapshot {
  // Stable registry identifier for this worker.
  readonly id: string;
  // Display order among the task's workers.
  readonly index: number;
  // Name of the worker agent.
  readonly agent: string;
  // Current or terminal lifecycle state.
  readonly status: "pending" | "running" | "completed" | "failed" | "aborted";
  // Short description supplied for the worker.
  readonly description?: string;
  // Full task prompt assigned to the worker.
  readonly task?: string;
  // Parent tool call that created the worker.
  readonly parentToolCallId?: string;
  // Launch position in its conversation, shared by workers of one Task call, when known.
  readonly launchRank?: number;
  // Tool currently running for the worker.
  readonly currentTool?: string;
  // Programs the worker's running bash call started, joined for display.
  readonly currentCommands?: string;
  // Latest intent reported by the worker.
  readonly lastIntent?: string;
  // Model the worker runs on, as the CLI resolved it.
  readonly model?: string;
  // Model role the Task call picked for the worker, when it named one.
  readonly modelRole?: string;
  // Thinking level the worker runs with, as the CLI resolved it.
  readonly thinkingLevel?: string;
  // Size of the worker's context window, in tokens.
  readonly contextWindow?: number;
  // Tokens of the worker's latest model request, as the CLI reports them.
  readonly contextTokens?: number;
  // Where omp compacts the worker's context; null when it will not, absent until the CLI reports it.
  readonly compactionBoundaries?: CompactionBoundaries | null;
  // Tokens the worker used over its whole run.
  readonly tokens?: number;
  // Model requests the worker made.
  readonly requests?: number;
  // Cost of the worker's run so far.
  readonly cost?: number;
  // Time the worker has run, in milliseconds.
  readonly durationMs?: number;
}

/**
 * The subagent transcript open in the chat view instead of the main one. The
 * host keeps the whole chain of open subagents, so a reload restores the same level.
 */
export interface SubagentView {
  // Open subagent ids, from the outermost to the one on screen.
  readonly path: readonly string[];
  // Whether a transcript file was found for the subagent on screen.
  readonly available: boolean;
  // Transcript entries of the subagent on screen, in display order.
  readonly entries: readonly SessionEntry[];
  // Message the subagent is streaming.
  readonly streamingMessage?: WireMessage;
  // Tool calls of the subagent that have not yet ended.
  readonly activeTools: readonly ActiveToolSnapshot[];
  // Labels of user-side messages another agent wrote, keyed by entry id.
  readonly senders: Readonly<Record<string, string>>;
  // Names of the skills in the subagent's context, in the order they first loaded; absent when none.
  readonly skills?: readonly string[];
  // The subagent's current plan; absent when it has none.
  readonly todoPhases?: RpcSessionState["todoPhases"];
  // Messages sent to the subagent that it has not taken yet, oldest first; absent when none.
  readonly queue?: readonly string[];
}

/**
 * An extension_ui_request{method:"select"} the webview must answer,
 * already correlated (or not) by session/approval-router.ts. Several can
 * be open at once and answering out of order is legal.
 */
export interface PendingApproval {
  // Identifier used to send the selected option.
  readonly requestId: string;
  // Title shown in the approval modal.
  readonly title: string;
  // Options the user picks from; the reply echoes the chosen string.
  readonly options: readonly string[];
  // Tool call associated with the approval, when omp names one.
  readonly toolCallId?: string;
  // Absolute path of the plan a plan approval asks about, which the user can open and edit first.
  readonly planFilePath?: string;
}

/**
 * One follow-up prompt queued locally while an agent turn runs — held by
 * this extension, not omp, because omp's RPC neither lists nor removes
 * queued messages. Carries only what the strip renders; the full prompt
 * (including images) stays in the host controller keyed by `id`.
 */
export interface QueuedPrompt {
  // Identifier used to remove or steer this queued prompt.
  readonly id: string;
  // Plain-text preview rendered in the queue.
  readonly text: string;
}

/**
 * The dictation capture of a conversation. omp records and transcribes; the composer shows the
 * preview in a locked draft while omp captures, then takes the final text once.
 */
export interface DictationCapture {
  // Identifier the host chose for this capture; the composer echoes it back once it took the text.
  readonly captureId: string;
  // What omp is doing, or `ended` once the final text waits for the composer.
  readonly state: "starting" | "recording" | "transcribing" | "ended";
  // The preview while omp captures, then the final text.
  readonly text: string;
  // Microphone loudness from 0 to 1 while omp records; absent until the first reading.
  readonly level?: number;
}

/**
 * Full state for a (re)attaching webview. Never partial: a webview that
 * reloads must be able to rebuild its entire view from one snapshot.
 */
export interface HostSnapshot<Form extends PendingForm = PendingForm> {
  // Lifecycle state of the omp child process, or of the session it hosts.
  readonly connectionState:
    | "untrusted"
    | "locating"
    | "setup"
    | "starting"
    | "handshaking"
    | "changing-session"
    | "ready"
    | "streaming"
    | "dead";
  // Exit evidence retained until omp is restarted.
  readonly processExit?: {
    // Process exit status, or null when signaled.
    readonly code: number | null;
    // Last stderr lines emitted before exit.
    readonly stderrTail: string;
    // Set when the extension stopped the CLI because its output was unusable.
    readonly reason?: "protocol_error";
  };
  // Reason a live connection cannot be used safely.
  readonly connectionError?: string;
  // Omp session state, when a session exists.
  readonly sessionState?: RpcSessionState;
  // Transcript entries in display order.
  readonly entries: readonly SessionEntry[];
  // Display ids of saved user messages that can be branched from.
  readonly branchableEntryIds: readonly string[];
  // Assistant message currently streaming.
  readonly streamingMessage?: WireMessage;
  // Tool calls that have not yet ended.
  readonly activeTools: readonly ActiveToolSnapshot[];
  // Task workers from the current session.
  readonly subagents: readonly SubagentSnapshot[];
  // Side questions (/btw) of the current session, newest first by opening time.
  readonly btwTopics: readonly BtwTopic[];
  // The side-question topic whose popup is open; absent when the composer talks to the main chat.
  readonly btwOpenTopicId?: string;
  // Select-style approvals awaiting a response.
  readonly pendingApprovals: readonly PendingApproval[];
  // HTML form request awaiting answers, such as the ask tool's questions.
  readonly pendingAsk?: Form;
  // Other extension requests for the fallback modal.
  readonly pendingGenericRequests: readonly PendingGenericRequest[];
  // Slash commands available to the webview.
  readonly availableCommands: readonly RpcAvailableSlashCommand[];
  // Active editor path, relative to the working folder or absolute.
  readonly activeFile?: string;
  // Whether the active editor tab shows a readable file or a text diff.
  readonly isActiveTabAttachable: boolean;
  // Absolute folder the agent runs in, when a folder is open.
  readonly workingFolder?: string;
  // Every folder open in the window, as absolute paths.
  readonly workspaceFolders?: readonly string[];
  // Container mode of the tab: whether this host supports it, whether the tab runs in a container, and the container it runs in.
  readonly container?: {
    readonly isAvailable: boolean;
    readonly isEnabled: boolean;
    readonly details?: ContainerDetails;
  };
  // Whether an assistant turn is in flight.
  readonly isStreaming: boolean;
  // Follow-up prompts in delivery order.
  readonly pendingQueue: readonly QueuedPrompt[];
  // Boolean mode toggles currently enabled.
  readonly activeModeToggles: readonly ModeToggleId[];
  // Toggles unavailable for the active model.
  readonly unavailableModeToggles: readonly ModeToggleId[];
  // Draft restored from a branched message, until the composer confirms it.
  readonly composerRestore?: ComposerRestore;
  // Whether the tab can dictate at all; false in a remote window, where omp cannot reach the user's microphone.
  readonly isDictationAvailable?: boolean;
  // The dictation capture in progress, or its final text until the composer takes it.
  readonly dictation?: DictationCapture;
  // The control for history before the last compaction, when it applies.
  readonly earlierHistory?: EarlierHistory;
  // The subagent transcript shown instead of the main one, when one is open.
  readonly subagentView?: SubagentView;
  // Counts the session changes omp accepted, rewinds included, so a click from an earlier conversation is recognised.
  readonly conversationRevision: number;
  // Names of the skills in the main session's context since its latest compaction, in the order they first loaded; absent when none.
  readonly skills?: readonly string[];
  // Status texts CLI extensions set, in the order their keys first arrived, without terminal colors; absent when none.
  readonly statusLine?: readonly string[];
  // Widgets CLI extensions set, in the order they were first set; absent when none.
  readonly widgets?: readonly ExtensionWidget[];
  // Advisors the agent is paused for at a turn boundary, empty for the unnamed default advisor; absent when not paused.
  readonly advisorWait?: readonly string[];
}

/**
 * A block of text a CLI extension keeps next to the message box.
 */
export interface ExtensionWidget {
  // The extension's name for the widget; setting it again replaces the widget.
  readonly key: string;
  // The widget's lines joined into one text, without terminal colors.
  readonly text: string;
  // The side of the message box the extension chose.
  readonly placement: "aboveEditor" | "belowEditor";
}

/**
 * State of the control that shows or hides the history a compaction or handoff
 * replaced. Absent when nothing is hidden or collapsing is turned off.
 */
export interface EarlierHistory {
  // Conversation messages before the point the agent still remembers.
  readonly count: number;
  // Whether those messages are currently shown.
  readonly expanded: boolean;
  // Display id of the first message the agent still remembers, where the shown history ends.
  readonly beforeEntryId?: string;
}

/**
 * A draft the host restored into the composer after branching. The host keeps
 * it until the composer acknowledges it, so a view that reloads mid-transition
 * still receives the prompt the user asked to continue from.
 */
export interface ComposerRestore {
  // Identifier the composer echoes back on acknowledgement.
  readonly id: string;
  // Session the draft belongs to; another session ignores it.
  readonly sessionId: string;
  // Text of the message the conversation continues from.
  readonly text: string;
  // Images carried by that message whose bytes were still available.
  readonly images: readonly ImageContent[];
}

/**
 * Incremental update to a HostSnapshot. Every field is optional; only
 * changed slices are sent.
 */
export type HostDelta<Form extends PendingForm = PendingForm> =
  | {
      // Changed connection lifecycle state.
      kind: "connectionState";
      // New lifecycle state.
      value: HostSnapshot["connectionState"];
      // Exit evidence when the connection ended.
      processExit?: HostSnapshot["processExit"];
      // Reason the connection cannot be used.
      connectionError?: HostSnapshot["connectionError"];
    }
  | {
      // Changed omp session state.
      kind: "sessionState";
      // New session state.
      value: RpcSessionState;
    }
  | {
      // Replaces the complete transcript.
      kind: "entriesReplaced";
      // Replacement entries in display order.
      entries: readonly SessionEntry[];
      // Display ids of branchable user messages in the replacement.
      branchableEntryIds: readonly string[];
      // State of the control for history before the last compaction, when it applies.
      earlierHistory?: EarlierHistory;
    }
  | {
      // Updates branch eligibility without replacing the displayed conversation.
      kind: "branchableEntryIds";
      // Display ids whose persisted CLI identities are available to the host.
      value: readonly string[];
    }
  | {
      // Appends transcript entries.
      kind: "entriesAppended";
      // Entries to append in display order.
      entries: readonly SessionEntry[];
    }
  | {
      // Replaces one displayed entry in place, matched by its id.
      kind: "entryReplaced";
      // The entry's new content.
      entry: SessionEntry;
    }
  | {
      // Changes the streaming assistant message.
      kind: "streamingMessage";
      // Current message, or undefined when streaming ended.
      value: WireMessage | undefined;
    }
  | {
      // Changes active tool calls.
      kind: "activeTools";
      // New active tool calls.
      value: readonly ActiveToolSnapshot[];
    }
  | {
      // Changes task workers.
      kind: "subagents";
      // New worker snapshots.
      value: readonly SubagentSnapshot[];
    }
  | {
      // Replaces the side questions of the current session.
      kind: "btwTopics";
      // New topics, newest first.
      value: readonly BtwTopic[];
    }
  | {
      // Replaces one side-question topic, or adds it when it is new.
      kind: "btwTopic";
      // The whole topic as it now stands.
      value: BtwTopic;
    }
  | {
      // Opens or closes the popup of a side-question topic.
      kind: "btwOpenTopic";
      // Topic whose popup is open, or undefined once it closed.
      value: string | undefined;
    }
  | {
      // Changes the skills in the main session's context.
      kind: "skills";
      // Skill names in the order they first loaded.
      value: readonly string[];
    }
  | {
      // Changes the status texts CLI extensions set.
      kind: "statusLine";
      // Status texts in the order their keys first arrived.
      value: readonly string[];
    }
  | {
      // Changes the widgets CLI extensions set.
      kind: "widgets";
      // All widgets in the order they were first set.
      value: readonly ExtensionWidget[];
    }
  | {
      // Starts or ends the pause for advisor review.
      kind: "advisorWait";
      // Named advisors the agent waits for, or undefined once the pause ended.
      value: readonly string[] | undefined;
    }
  | {
      // Changes pending approvals.
      kind: "pendingApprovals";
      // New pending approvals.
      value: readonly PendingApproval[];
    }
  | {
      // Changes the question request.
      kind: "pendingAsk";
      // New request, or undefined when answered.
      value: Form | undefined;
    }
  | {
      // Changes fallback modal requests.
      kind: "pendingGenericRequests";
      // New pending fallback requests.
      value: readonly PendingGenericRequest[];
    }
  | {
      // Changes available slash commands.
      kind: "availableCommands";
      // New command list.
      value: readonly RpcAvailableSlashCommand[];
    }
  | {
      // Changes active editor context.
      kind: "activeFile";
      // Active file path, if available.
      value: string | undefined;
      // Whether the active editor tab shows a readable file or a text diff.
      isActiveTabAttachable: boolean;
    }
  | {
      // Changes streaming lifecycle flag.
      kind: "streaming";
      // Whether an assistant turn is active.
      value: boolean;
    }
  | {
      // Changes queued prompts.
      kind: "pendingQueue";
      // New prompt queue.
      value: readonly QueuedPrompt[];
    }
  | {
      // Changes enabled mode toggles.
      kind: "activeModeToggles";
      // New enabled toggle set.
      value: readonly ModeToggleId[];
    }
  | {
      // Changes unavailable mode toggles.
      kind: "unavailableModeToggles";
      // New unavailable toggle set.
      value: readonly ModeToggleId[];
    }
  | {
      // Changes the draft restored from a branched message.
      kind: "composerRestore";
      // New restoration, or undefined once the composer applied it.
      value: ComposerRestore | undefined;
    }
  | {
      // Changes the dictation capture.
      kind: "dictation";
      // New capture state, or undefined once there is none.
      value: DictationCapture | undefined;
    }
  | {
      // Opens, replaces or closes the subagent view.
      kind: "subagentView";
      // New view, or undefined when the main transcript is shown again.
      value: SubagentView | undefined;
    }
  | {
      // Marks that omp accepted a session change.
      kind: "conversationRevision";
      // The new revision.
      value: number;
    }
  | {
      // Appends entries to the subagent view.
      kind: "subagentEntriesAppended";
      // Entries to append in display order.
      entries: readonly SessionEntry[];
      // Sender labels of the appended entries that another agent wrote.
      senders: Readonly<Record<string, string>>;
    }
  | {
      // Replaces one entry of the subagent view in place, matched by its id.
      kind: "subagentEntryReplaced";
      // The entry's new content.
      entry: SessionEntry;
    }
  | {
      // Changes the message the open subagent is streaming.
      kind: "subagentStreamingMessage";
      // Current message, or undefined when streaming ended.
      value: WireMessage | undefined;
    }
  | {
      // Changes the open subagent's active tool calls.
      kind: "subagentActiveTools";
      // New active tool calls.
      value: readonly ActiveToolSnapshot[];
    }
  | {
      // Changes the open subagent's plan.
      kind: "subagentTodoPhases";
      // New plan, empty when it has none.
      value: RpcSessionState["todoPhases"];
    }
  | {
      // Changes the messages waiting for the open subagent to take them.
      kind: "subagentQueue";
      // Waiting messages, oldest first, empty when none.
      value: readonly string[];
    };

/**
 * The label the session controller writes onto an assistant message aborted
 * by a steer handoff, and the webview's cue to render that note quietly (with
 * the steer icon) instead of as an error. Shared so host and webview agree
 * on the exact string.
 */
export const STEER_TAKEOVER_LABEL = "Steering...";
