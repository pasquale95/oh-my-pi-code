// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { HostSnapshot, ModeToggleId, SubagentSnapshot } from "../../../protocol/host-state";
import { Icon } from "../../components/Icon/Icon";
import type { HostStore } from "../../state/store";
import { useHostSelector } from "../../state/use-host-selector";
import { useHostSnapshot } from "../../state/use-host-snapshot";
import { ChipAction } from "../ChipAction/ChipAction";
import { CompletionPalette } from "../CompletionPalette/CompletionPalette";
import { ComposerAttachments } from "../ComposerAttachments/ComposerAttachments";
import { DockBar } from "../DockBar/DockBar";
import { MentionTextarea } from "../MentionTextarea/MentionTextarea";
import { QueuedPrompts } from "../QueuedPrompts/QueuedPrompts";
import { SessionTreePopover } from "../SessionTreePopover/SessionTreePopover";
import { SideQuestionPopover } from "../SideQuestionPopover/SideQuestionPopover";
import { continueList } from "../helpers/continue-list";
import { withExtensionCommands } from "../helpers/extension-commands";
import { useCompletionPalette } from "../hooks/use-completion-palette";
import { useComposerDraft } from "../hooks/use-composer-draft";
import { usePromptHistory } from "../hooks/use-prompt-history";
import { useSideQuestion } from "../hooks/use-side-question";

const COMPOSER_FIELDS = [
  "availableCommands",
  "isStreaming",
  "connectionState",
  "sessionState",
  "pendingQueue",
  "activeFile",
  "workspaceFolders",
  "isActiveTabAttachable",
  "activeModeToggles",
  "unavailableModeToggles",
  "composerRestore",
  "dictation",
  "isDictationAvailable",
] as const;
const EMPTY_COMMANDS: HostSnapshot["availableCommands"] = [];
const EMPTY_QUEUE: HostSnapshot["pendingQueue"] = [];
const EMPTY_MODES: readonly ModeToggleId[] = [];
const EMPTY_SUBAGENT_QUEUE: readonly string[] = [];

/**
 * The subagent the composer talks to, with the readouts its dock shows.
 */
type SubagentTarget = { readonly id: string } & Partial<
  Pick<SubagentSnapshot, "model" | "thinkingLevel" | "agent" | "modelRole">
>;

/**
 * Selects the subagent on screen and only the figures the dock shows, so
 * streamed tokens and other workers' progress do not render the composer.
 *
 * @param snapshot the rendered host snapshot
 * @returns the subagent target, or undefined while the main chat is shown
 */
function selectTarget(snapshot: HostSnapshot | undefined): SubagentTarget | undefined {
  const id = snapshot?.subagentView?.path.at(-1);
  if (id === undefined) {
    return undefined;
  }
  const worker = snapshot?.subagents.find((subagent) => subagent.id === id);

  return {
    id,
    model: worker?.model,
    thinkingLevel: worker?.thinkingLevel,
    agent: worker?.agent,
    modelRole: worker?.modelRole,
  };
}

/**
 * Selects the messages waiting for the subagent on screen to take them.
 *
 * @param snapshot the rendered host snapshot
 * @returns the waiting messages, oldest first, empty while the main chat is shown
 */
function selectSubagentQueue(snapshot: HostSnapshot | undefined): readonly string[] {
  return snapshot?.subagentView?.queue ?? EMPTY_SUBAGENT_QUEUE;
}

/**
 * Continues a markdown list at the caret as one browser edit, so the draft
 * updates through the normal change event and one undo reverts it. When the
 * browser rejects the edit, the selection goes back to where the user left it.
 *
 * @param textarea the composer's text box
 * @returns the caret after the edit, or undefined when the native newline should run
 */
function continueListInTextarea(textarea: HTMLTextAreaElement): number | undefined {
  // Work out the edit; no list at the caret means a plain newline.
  const { selectionStart, selectionEnd, selectionDirection } = textarea;
  const edit = continueList(textarea.value, selectionStart, selectionEnd);
  if (!edit) {
    return undefined;
  }

  // Replace the whole changed span through the browser, so its undo history records it.
  // An empty replacement uses "delete" so browsers that ignore an empty insertText still clear the span.
  textarea.setSelectionRange(edit.from, edit.to);
  const applied =
    edit.insert === ""
      ? document.execCommand("delete")
      : document.execCommand("insertText", false, edit.insert);
  if (!applied) {
    // Put the selection back, so the native newline lands at the caret instead of over the span.
    textarea.setSelectionRange(selectionStart, selectionEnd, selectionDirection);

    return undefined;
  }

  // The edit leaves the caret at the span's end; move it into the new item.
  textarea.setSelectionRange(edit.caret, edit.caret);

  return edit.caret;
}

/**
 * The bottom dock where you write to the agent: the text input, the
 * attachments you add to a prompt, the suggestion palette that appears
 * while you type, and the row of controls that sends the message (or
 * stops a running turn).
 *
 * While a subagent is on screen the same dock talks to that subagent: a
 * message steers it while it runs and Stop cancels only it. Attachments,
 * the queue, modes and model selection belong to the main session, so they
 * are hidden or shown as fixed values, and the input is read-only once the
 * subagent no longer runs.
 *
 * A side question opens its topic above the dock, and the dock then talks to
 * that topic: a message asks a follow-up, Stop and Escape stop its answer, and
 * the main draft with its attachments waits aside. The topic's popup and chip,
 * the input, Send or Stop and the topic picker form one boundary; Escape on an
 * idle topic or a press outside it, another dock control included, returns the
 * dock to the main agent.
 *
 * @param store the authoritative host store supplying composer controls, editor context and prompt-submission intents
 * @param fileIconsRevision optional manifest revision that crosses the memo boundary to refresh file icons without resetting the draft
 * @param density the transcript's spacing preset, which the side-question thread shares
 * @param showStatusLine whether the dock shows the statuses omp extensions set
 * @param showDictation whether the user turned on the microphone button and the dictation shortcut
 * @returns the composer dock, or nothing before the first snapshot
 */
export const Composer = memo(function Composer({
  store,
  density = "comfortable",
  showStatusLine = true,
  showDictation = false,
}: {
  store: HostStore;
  fileIconsRevision?: number;
  density?: "comfortable" | "compact";
  showStatusLine?: boolean;
  showDictation?: boolean;
}): ReactNode {
  // Observe only host fields used by composer controls, retaining stable pre-snapshot values.
  const snapshot = useHostSnapshot(store, COMPOSER_FIELDS);
  const availableCommands = useMemo(
    () => withExtensionCommands(snapshot?.availableCommands ?? EMPTY_COMMANDS),
    [snapshot?.availableCommands],
  );
  const pendingQueue = snapshot?.pendingQueue ?? EMPTY_QUEUE;
  const activeModeToggles = snapshot?.activeModeToggles ?? EMPTY_MODES;
  const unavailableModeTogglesFromCli = snapshot?.unavailableModeToggles ?? EMPTY_MODES;
  const sessionState = snapshot?.sessionState;
  // A loop without a prompt repeats the next one that reaches the agent.
  const isLoopWaiting = sessionState?.loop ? sessionState.loop.state !== "running" : false;
  const activeFile = snapshot?.activeFile;
  const workspaceFolders = snapshot?.workspaceFolders;
  const isActiveTabAttachable = snapshot?.isActiveTabAttachable ?? false;
  const isStreaming = snapshot?.isStreaming ?? false;
  const isChangingSession = snapshot?.connectionState === "changing-session";
  const isDisconnected = snapshot?.connectionState === "dead";
  const isConnected =
    snapshot?.connectionState === "ready" || snapshot?.connectionState === "streaming";

  // On a subagent view the dock addresses that subagent, which accepts messages only while it runs.
  const target = useHostSelector(store, selectTarget);
  const subagentId = target?.id;
  // omp names no queued message, so its position keys the row.
  const subagentQueue = useHostSelector(store, selectSubagentQueue);
  const subagentQueueItems = useMemo(
    () => subagentQueue.map((text, index) => ({ id: String(index), text })),
    [subagentQueue],
  );
  const isSubagentIdle = subagentId !== undefined && !isStreaming;
  // Opening or leaving a subagent holds every action until the new conversation is on screen.
  const isNavigating = useSyncExternalStore(store.subscribe, store.isNavigating);
  // Connect the draft, palette and side questions through the single input and text state.
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const side = useSideQuestion(store, textareaRef);
  const { topicId, isTopicMode } = side;
  const restore = snapshot?.composerRestore;
  const draft = useComposerDraft(
    store,
    isConnected,
    // An empty Enter must not turn a queued message into the loop prompt by accident.
    isLoopWaiting ? EMPTY_QUEUE : pendingQueue,
    availableCommands,
    restore?.sessionId === sessionState?.sessionId ? restore : undefined,
    subagentId,
    topicId,
  );

  // A dictation fills the main draft only, so a side question or a subagent keeps its own draft,
  // input and dock while one runs; the capture shows again once the main chat is back.
  const isMainScope = subagentId === undefined && topicId === undefined;
  const dictation = snapshot?.dictation;
  const dictationState =
    !isMainScope || dictation?.state === "ended" ? undefined : dictation?.state;
  // A session change, a lost connection, an idle subagent or a dictation keeps the draft but stops edits to it.
  const isReadOnly =
    isChangingSession ||
    isDisconnected ||
    isSubagentIdle ||
    isNavigating ||
    dictationState !== undefined;
  const cycleThinkingRef = useRef<(() => void) | null>(null);

  // The final text of a capture goes into the main draft once, ahead of any editor context added
  // while omp recorded; the host then forgets it. While a side question or a subagent holds the
  // input, the text waits for the main chat to return.
  const appliedDictations = useRef(new Set<string>());
  const setDraftText = draft.setText;
  useEffect(() => {
    if (
      !isMainScope ||
      dictation?.state !== "ended" ||
      appliedDictations.current.has(dictation.captureId)
    ) {
      return;
    }
    appliedDictations.current.add(dictation.captureId);
    const { text } = dictation;
    setDraftText((previous) => (previous.trim() ? `${text} ${previous.trimStart()}` : text));
    store.sendIntent({ kind: "dictationApplied", captureId: dictation.captureId });
  }, [store, dictation, setDraftText, isMainScope]);

  // The microphone shows only where a capture can start: omp has speech-to-text on, and the chat is
  // an idle main chat with an empty draft.
  const canDictate =
    showDictation &&
    snapshot?.isDictationAvailable === true &&
    sessionState?.dictationAvailable === true &&
    isConnected &&
    !isStreaming &&
    !isReadOnly &&
    isMainScope &&
    draft.text.trim().length === 0;

  // One rule for the dock button, the shortcut and Enter: a running turn keeps the dock's Stop, a
  // capture in progress stops, and an eligible empty draft starts one.
  const dictationAction = isStreaming
    ? undefined
    : dictationState === "starting" || dictationState === "recording"
      ? "stop"
      : canDictate
        ? "start"
        : undefined;
  /**
   * Starts or stops a dictation as the current rule says, and keeps focus in the message box, where
   * Enter stops and then sends, instead of on a dock button the capture disables or replaces.
   */
  const runDictation = () => {
    if (dictationAction === undefined) {
      return;
    }
    store.sendIntent({ kind: dictationAction === "stop" ? "stopDictation" : "startDictation" });
    textareaRef.current?.focus();
  };
  const runDictationRef = useRef(runDictation);
  runDictationRef.current = runDictation;
  useEffect(() => store.onDictationShortcut(() => runDictationRef.current()), [store]);

  const palette = useCompletionPalette(
    store,
    availableCommands,
    draft.text,
    draft.setText,
    textareaRef,
    subagentId === undefined,
  );
  const onHistoryKeyDown = usePromptHistory(
    store,
    draft.text,
    draft.setText,
    textareaRef,
    subagentId === undefined && !isTopicMode,
  );
  const unavailableModeToggles = useMemo((): readonly ModeToggleId[] => {
    // omp reports whether Fast changes requests for this model; while Fast shows on, the switch
    // stays usable so the user can turn it off.
    if (sessionState?.fastModeSupported !== false || activeModeToggles.includes("fast")) {
      return unavailableModeTogglesFromCli;
    }
    return [...unavailableModeTogglesFromCli, "fast"];
  }, [sessionState?.fastModeSupported, activeModeToggles, unavailableModeTogglesFromCli]);

  // The branch and tree picker belongs to the session it opened on, so a session change closes it.
  const sessionId = sessionState?.sessionId;
  const [treePicker, setTreePicker] = useState<{ mode: "branch" | "tree"; sessionId: string }>();
  // `/goal` alone bumps the request, which the dock answers by opening its goal popover.
  const [goalRequest, setGoalRequest] = useState(0);
  if (treePicker && (treePicker.sessionId !== sessionId || subagentId !== undefined)) {
    setTreePicker(undefined);
  }

  /**
   * Opens a topic, leaving any completion of the main draft behind.
   *
   * @param recordId the topic to open
   */
  const openSideQuestion = (recordId: string) => {
    store.sendIntent({ kind: "setBtwOpenTopic", recordId });
    palette.setTrigger(undefined);
  };
  /**
   * Submits the draft or opens its requested local picker without sending a prompt.
   *
   * @param steer whether to steer the running turn
   */
  const submit = (steer: boolean) => {
    // omp answers one side question at a time, so a follow-up waits for the running one.
    if (isTopicMode && side.isAnyRunning) {
      return;
    }
    const result = draft.send(steer);

    // Local model selection reuses the dollar trigger and preserves attachments.
    if (result === "modelPicker") {
      palette.applyText("$", 1);
      textareaRef.current?.focus();
      return;
    }

    // `/branch` and `/tree` open their picker above the composer and leave the attachments.
    if (result === "branch" || result === "tree") {
      draft.setText("");
      palette.setTrigger(undefined);
      if (sessionId) {
        setTreePicker({ mode: result, sessionId });
      }
      return;
    }
    // `/btw` alone lists the topics above the composer.
    if (result === "sideQuestions") {
      draft.setText("");
      palette.setTrigger(undefined);
      side.openPicker();
      return;
    }
    // `/goal` alone opens the goal above the composer.
    if (result === "goal") {
      draft.setText("");
      palette.setTrigger(undefined);
      setGoalRequest((request) => request + 1);

      return;
    }
    if (result) {
      palette.setTrigger(undefined);
    }
  };

  // Palette keys take precedence over submitting or aborting the turn.
  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Leave keys to the IME while it composes, so Enter accepts a candidate instead of sending.
    if (event.nativeEvent.isComposing) {
      return;
    }
    // Keep Shift+Tab inside the message box so it cycles thinking effort instead of moving focus.
    if (
      event.key === "Tab" &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey
    ) {
      event.preventDefault();
      if (!isReadOnly) {
        cycleThinkingRef.current?.();
      }

      return;
    }
    // Keep Enter and completion shortcuts inert while the draft is read-only. During a dictation,
    // a fresh Enter stops the capture instead, so a second Enter sends the final text.
    if (isReadOnly) {
      if (event.key === "Enter") {
        event.preventDefault();
        if (!event.repeat && dictationAction === "stop") {
          runDictation();
        }
      }

      return;
    }
    if (!isTopicMode && palette.onPaletteKeyDown(event)) {
      return;
    }
    if (onHistoryKeyDown(event)) {
      return;
    }
    // Shift+Enter continues a markdown list; without one, the native newline runs.
    if (
      event.key === "Enter" &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey
    ) {
      const caret = continueListInTextarea(event.currentTarget);
      if (caret !== undefined) {
        event.preventDefault();
        // The palette restores its caret after paint and re-detects triggers, so it needs the new one.
        if (!isTopicMode) {
          palette.applyText(event.currentTarget.value, caret);
        }
      }

      return;
    }
    // A held Enter repeats; only a fresh press sends, so holding it never sends twice.
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (!event.repeat) {
        submit(event.metaKey || event.ctrlKey);
      }
      return;
    }
    // A topic's Escape belongs to the composer boundary, so it never stops the main turn.
    if (event.key === "Escape" && isConnected && isStreaming && !isTopicMode) {
      event.stopPropagation();
      event.preventDefault();
      const path = store.viewPath();
      store.sendIntent(
        subagentId === undefined ? { kind: "abort", path } : { kind: "cancelSubagent", path },
      );
    }
  };

  // Picked files join the draft as attachments; a failed or cancelled picker leaves it as it is.
  const attachPickedFiles = () => {
    void store.pickFiles().then(
      (paths) => {
        for (const path of paths) {
          draft.attachFile(path);
        }
        textareaRef.current?.focus();
      },
      () => {},
    );
  };

  // Keep hook order stable while waiting for the first authoritative snapshot.
  if (!snapshot) {
    return null;
  }

  // Render each surface with actions owned by the draft or host.
  return (
    <div
      className="omp-composer"
      data-idle={isSubagentIdle || undefined}
      data-dictating={dictationState === "recording" || undefined}
      style={
        dictationState === "recording" && dictation?.level !== undefined
          ? ({
              // Raw RMS of speech sits near 0.05, so this uses omp's own meter curve to turn it into a visible glow.
              "--omp-dictation-level": Math.min(1, Math.sqrt(Math.max(0, dictation.level) * 5)),
            } as CSSProperties)
          : undefined
      }
      onKeyDown={side.onBoundaryKeyDown}
    >
      {/* An open topic names its opening question above the input, where the main attachments were. */}
      {isTopicMode ? (
        <div className="omp-context-chips omp-active-file-row omp-side-question-chip">
          <div className="omp-active-file" title={side.question} tabIndex={-1}>
            <Icon name="comment-discussion" />
            <span className="omp-active-file-name">
              {l10n.t("Side question: {0}", side.question ?? "")}
            </span>
            <ChipAction
              icon="close"
              aria-label={l10n.t("Return to the main chat")}
              title={l10n.t("Return to the main chat")}
              onClick={side.closeTopic}
            />
          </div>
        </div>
      ) : null}
      {subagentId === undefined && !isTopicMode ? (
        <>
          <QueuedPrompts
            items={pendingQueue}
            isConnected={isConnected}
            isLoopWaiting={isLoopWaiting}
            onSteer={(id) => store.sendIntent({ kind: "steerQueuedPrompt", id })}
            onRemove={(id) => store.sendIntent({ kind: "removeQueuedPrompt", id })}
          />
          <ComposerAttachments
            activeFile={activeFile}
            workspaceFolders={workspaceFolders}
            isActiveTabAttachable={isActiveTabAttachable}
            attachedPaths={draft.attachedPaths}
            images={draft.images}
            onAttach={(path) => {
              draft.attachFile(path);
              textareaRef.current?.focus();
            }}
            onRemoveFile={draft.removeFile}
            onRemoveImage={draft.removeImage}
          />
        </>
      ) : null}
      {/* omp has no command to remove or steer a subagent's queued message, so its rows only show what waits. */}
      {subagentId !== undefined ? (
        <QueuedPrompts items={subagentQueueItems} isConnected={isConnected} />
      ) : null}
      {treePicker ? (
        <SessionTreePopover
          store={store}
          mode={treePicker.mode}
          sessionId={treePicker.sessionId}
          onClose={() => setTreePicker(undefined)}
        />
      ) : null}
      {/* Keyed by topic, so another topic's thread starts at its bottom again. */}
      {isTopicMode ? (
        <SideQuestionPopover
          key={topicId}
          store={store}
          density={density}
          onClose={side.closeTopic}
          onSent={side.focusInput}
          stopRef={side.stopButtonRef}
          closeRef={side.closeButtonRef}
        />
      ) : null}
      {!isReadOnly && !isTopicMode ? <CompletionPalette palette={palette} /> : null}
      <MentionTextarea
        text={dictationState === undefined ? draft.text : (dictation?.text ?? "")}
        readOnly={isReadOnly}
        placeholder={
          isDisconnected
            ? l10n.t("omp is not connected")
            : isSubagentIdle
              ? l10n.t("This agent is not running")
              : isTopicMode
                ? l10n.t("Ask a follow-up")
                : dictationState === "starting"
                  ? l10n.t("Loading speech model…")
                  : dictationState === "recording"
                    ? l10n.t("Listening…")
                    : dictationState === "transcribing"
                      ? l10n.t("Transcribing…")
                      : isLoopWaiting && subagentId === undefined
                        ? l10n.t("The loop repeats your next prompt")
                        : undefined
        }
        textareaRef={textareaRef}
        store={store}
        commands={subagentId === undefined && !isTopicMode ? availableCommands : EMPTY_COMMANDS}
        trigger={isReadOnly || isTopicMode ? undefined : palette.trigger}
        onChange={isTopicMode ? draft.setText : palette.applyText}
        onKeyDown={onKeyDown}
        onPaste={draft.onPaste}
      />
      <DockBar
        sessionState={sessionState}
        isStreaming={isConnected && isStreaming}
        isNavigating={isNavigating}
        canSend={
          isConnected &&
          !isReadOnly &&
          draft.text.trim().length > 0 &&
          !(isTopicMode && side.isAnyRunning)
        }
        onSend={() => submit(false)}
        store={store}
        activeModeToggles={activeModeToggles}
        unavailableModeToggles={unavailableModeToggles}
        disabled={isDisconnected}
        subagent={target}
        canAttach={!isReadOnly && !isTopicMode}
        onAttachFiles={attachPickedFiles}
        sideQuestion={
          topicId === undefined
            ? undefined
            : {
                isRunning: side.isTopicRunning,
                onStop: () => store.cancelBtw(topicId),
                stopRef: side.stopButtonRef,
              }
        }
        sideQuestionPickerRequest={side.pickerRequest}
        onPickSideQuestion={openSideQuestion}
        goalRequest={goalRequest}
        showStatusLine={showStatusLine}
        dictationState={dictationState}
        canDictate={canDictate}
        onDictation={runDictation}
        cycleThinkingRef={cycleThinkingRef}
      />
    </div>
  );
});
