// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useRef, useState, type ReactNode, type RefCallback, type RefObject } from "react";
import type { ContainerDetails } from "../../../protocol/container";
import { liveGoal } from "../../../protocol/goal";
import type { HostSnapshot, ModeToggleId, SubagentSnapshot } from "../../../protocol/host-state";
import type { RpcSessionState } from "../../../protocol/omp";
import { Icon } from "../../components/Icon/Icon";
import type { HostStore } from "../../state/store";
import { useHostSelector } from "../../state/use-host-selector";
import { todoProgress } from "../../transcript/helpers/todo";
import { ContainerControl } from "../ContainerControl/ContainerControl";
import { ContextControl } from "../ContextControl/ContextControl";
import { DictationBars } from "../DictationBars/DictationBars";
import { GoalControl } from "../GoalControl/GoalControl";
import { selectWork } from "../helpers/select-work";
import { LoopControl } from "../LoopControl/LoopControl";
import { ModelControl } from "../ModelControl/ModelControl";
import { ModesControl } from "../ModesControl/ModesControl";
import { SideQuestionsControl } from "../SideQuestionsControl/SideQuestionsControl";
import { SkillsControl } from "../SkillsControl/SkillsControl";
import { StatusLine, useStatusLineWraps, useStatusTexts } from "../StatusLine/StatusLine";
import { SubagentReadout } from "../SubagentReadout/SubagentReadout";
import { SubagentsControl } from "../SubagentsControl/SubagentsControl";
import { ThinkingControl } from "../ThinkingControl/ThinkingControl";
import { TodoControl } from "../TodoControl/TodoControl";

// Shared empty list, so a hidden status line keeps a stable value.
const NO_STATUS: readonly string[] = [];

/**
 * Selects the container the tab runs in.
 *
 * @param snapshot the rendered host snapshot
 * @returns the container's details, or undefined while the tab runs on the host
 */
function selectContainerDetails(snapshot: HostSnapshot | undefined): ContainerDetails | undefined {
  return snapshot?.container?.details;
}

/**
 * The dock's control row — the strip below the textarea's hairline
 * divider — holding the attach button, which model is answering, how hard it
 * is thinking, how fast, how much context is left, and the send/stop action.
 *
 * Model and thinking level are pills because they are *controls* — each
 * opens its own in-webview popover (the model picker grouped by provider,
 * the thinking-level list limited to what the active model supports).
 * The popovers spawn above the whole composer — the dock row is static,
 * so they position against .omp-composer — and each dismisses itself on
 * Escape, a pointerdown outside it and its pill, or focus leaving. The host's
 * QuickPick commands stay registered for the command palette; the pills
 * no longer delegate to them. The rate is a readout, so it is quiet text.
 * The context meter belongs to the row but shows on the composer's top edge, and
 * opens the context statistics of the conversation on screen. While the conversation on
 * screen has an open task, its Todo button follows the thinking control; once it
 * has spawned a direct worker, the subagents button follows too. Skills in its
 * context get their own button before the Todo one, and a goal and a loop in the main
 * session get theirs after the subagents. `/goal` alone opens the goal's popover too. Their popovers
 * close when the conversation changes or their button goes away. The main
 * session's side questions get the last button, with the topic picker it opens,
 * which `/btw` alone opens too. While the tab runs in a container, a read-only container
 * button follows the model controls. While a topic is open, the action stops or sends
 * its side question instead of the main turn. With an empty draft and an idle agent the
 * action records a dictation instead, and stops it while omp captures.
 *
 * @param sessionState omp's own session state, when a session exists
 * @param isStreaming whether an assistant turn is in flight
 * @param isNavigating whether the chat view is changing conversation, which holds Stop
 * @param canSend whether the composer holds something worth sending
 * @param onSend called when the user sends the draft
 * @param store used to fetch the catalog and invoke host commands
 * @param activeModeToggles the tracked boolean toggles currently on
 *   (plan/advisor/fast/extended context/computer/loop) — see ModeToggleId's own doc comment
 * @param unavailableModeToggles toggles the CLI has reported unavailable for the
 *   active model — ModeTogglePopover disables their switch
 * @param disabled whether the model, thinking and mode controls are unavailable
 * @param subagent the subagent on screen; its dock shows its model and thinking level as
 *   fixed values, its agent profile and model role as chips, hides modes and stops only it
 * @param canAttach whether the attach button can open the file picker
 * @param onAttachFiles called when the user asks to attach files
 * @param sideQuestion the open side-question topic, whose answer the action stops while it runs
 * @param sideQuestionPickerRequest changes whenever the composer asks to open the topic picker
 * @param onPickSideQuestion opens the side-question topic picked in the picker
 * @param goalRequest changes whenever the composer asks to open the goal popover
 * @param showStatusLine whether the free space of the row shows the statuses omp extensions set
 * @param dictationState what omp does for the capture in progress, absent when none runs
 * @param canDictate whether the action can start a dictation instead of sending
 * @param onDictation starts or stops the dictation, with the same rule as its keyboard shortcut
 * @param cycleThinkingRef optional ref receiving the circular thinking-effort shortcut handler
 * @returns the rendered control row
 */
export function DockBar({
  sessionState,
  isStreaming,
  isNavigating = false,
  canSend,
  onSend,
  store,
  activeModeToggles = [],
  unavailableModeToggles = [],
  disabled = false,
  subagent,
  canAttach = false,
  onAttachFiles,
  sideQuestion,
  sideQuestionPickerRequest = 0,
  onPickSideQuestion,
  goalRequest = 0,
  showStatusLine = false,
  dictationState,
  canDictate = false,
  onDictation,
  cycleThinkingRef,
}: {
  sessionState: RpcSessionState | undefined;
  isStreaming: boolean;
  isNavigating?: boolean;
  canSend: boolean;
  onSend: () => void;
  store: HostStore;
  activeModeToggles?: readonly ModeToggleId[];
  unavailableModeToggles?: readonly ModeToggleId[];
  disabled?: boolean;
  subagent?: Partial<Pick<SubagentSnapshot, "model" | "thinkingLevel" | "agent" | "modelRole">>;
  canAttach?: boolean;
  onAttachFiles?: () => void;
  sideQuestion?: {
    readonly isRunning: boolean;
    readonly onStop: () => void;
    readonly stopRef?: RefCallback<HTMLButtonElement>;
  };
  sideQuestionPickerRequest?: number;
  onPickSideQuestion?: (recordId: string) => void;
  goalRequest?: number;
  showStatusLine?: boolean;
  dictationState?: "starting" | "recording" | "transcribing";
  canDictate?: boolean;
  onDictation?: () => void;
  cycleThinkingRef?: RefObject<(() => void) | null>;
}): ReactNode {
  // Coordinate one open popover while each control owns its local state.
  const tps = sessionState?.tokensPerSecond;
  const [popover, setPopover] = useState<
    | "model"
    | "thinking"
    | "modeToggles"
    | "context"
    | "todo"
    | "subagents"
    | "skills"
    | "container"
    | "loop"
    | "goal"
    | "sideQuestions"
    | undefined
  >(undefined);
  // `/btw` alone opens the topic picker through the same single open popover.
  const [pickerRequest, setPickerRequest] = useState(sideQuestionPickerRequest);
  if (pickerRequest !== sideQuestionPickerRequest) {
    setPickerRequest(sideQuestionPickerRequest);
    setPopover("sideQuestions");
  }
  // `/goal` alone does the same for the goal.
  const [shownGoalRequest, setShownGoalRequest] = useState(goalRequest);
  if (shownGoalRequest !== goalRequest) {
    setShownGoalRequest(goalRequest);
    setPopover("goal");
  }
  // A disabled dock cannot keep a picker open that would still send selections; the read-only
  // context statistics, plan and workers stay available.
  if (disabled && (popover === "model" || popover === "thinking" || popover === "modeToggles")) {
    setPopover(undefined);
  }

  // Observe only the work the status buttons show, so streamed tokens do not render the dock.
  const work = useHostSelector(store, selectWork);
  const { closed, total } = todoProgress(work.todoPhases);
  const hasOpenTasks = closed < total;
  const hasWorkers = work.totalCount > 0;
  const hasSkills = work.skills.length > 0;
  const container = useHostSelector(store, selectContainerDetails);
  // A loop repeats prompts of the main session only.
  const loop = subagent ? undefined : sessionState?.loop;
  // A goal belongs to the main session too. A popover open while it starts or ends would turn
  // from the goal into the new-goal form or back, so it closes.
  const goal = subagent ? undefined : liveGoal(sessionState?.goal);
  const [goalId, setGoalId] = useState(goal?.id);
  const [conversation, setConversation] = useState(work.conversation);
  if (goalId !== goal?.id) {
    setGoalId(goal?.id);
    if (popover === "goal") {
      setPopover(undefined);
    }
  }

  // The plan and workers popovers never outlive their conversation or their button; the topic
  // picker, which `/btw` alone opens without a topic, outlives no conversation.
  const isNewConversation = conversation !== work.conversation;
  if (isNewConversation) {
    setConversation(work.conversation);
  }
  if (
    (popover === "todo" && (isNewConversation || !hasOpenTasks)) ||
    (popover === "skills" && (isNewConversation || !hasSkills)) ||
    (popover === "container" && !container) ||
    (popover === "loop" && !loop) ||
    (popover === "goal" && isNewConversation) ||
    (popover === "subagents" && (isNewConversation || !hasWorkers)) ||
    (popover === "sideQuestions" && isNewConversation)
  ) {
    setPopover(undefined);
  }

  /**
   * Closes the currently open dock popover.
   *
   * @returns nothing
   */
  const closePopover = () => setPopover(undefined);

  // Extension statuses sit in the free space between the controls, or on their own line below
  // when they do not fit there, so the controls always keep their room.
  const freeSpaceRef = useRef<HTMLDivElement>(null);
  const statusLineRef = useRef<HTMLDivElement>(null);
  const allStatusTexts = useStatusTexts(store);
  const statusTexts = showStatusLine ? allStatusTexts : NO_STATUS;
  const statusWraps = useStatusLineWraps(freeSpaceRef, statusLineRef, statusTexts);

  // The dictation action names what omp is doing for the capture.
  const dictationLabel =
    dictationState === "starting"
      ? l10n.t("Loading speech model…")
      : dictationState === "recording"
        ? l10n.t("Stop dictation")
        : l10n.t("Transcribing…");

  // Compose the controls without adding wrappers that alter the dock layout.
  return (
    <>
      <div className="omp-dock-bar">
        {subagent ? null : (
          <button
            type="button"
            className="omp-attach-button"
            disabled={!canAttach}
            onClick={onAttachFiles}
            aria-label={l10n.t("Attach files")}
            title={l10n.t("Attach files")}
          >
            <Icon name="add" />
          </button>
        )}
        {subagent ? (
          <SubagentReadout store={store} subagent={subagent} />
        ) : (
          <div className="omp-control-group">
            <ModelControl
              sessionState={sessionState}
              store={store}
              disabled={disabled}
              isOpen={popover === "model"}
              onToggle={() => setPopover((p) => (p === "model" ? undefined : "model"))}
              onClose={closePopover}
            />
            <ThinkingControl
              sessionState={sessionState}
              store={store}
              disabled={disabled}
              isOpen={popover === "thinking"}
              onToggle={() => setPopover((p) => (p === "thinking" ? undefined : "thinking"))}
              onOpen={() => setPopover("thinking")}
              onClose={closePopover}
              cycleRef={cycleThinkingRef}
            />
          </div>
        )}
        {container ? (
          <ContainerControl
            details={container}
            isOpen={popover === "container"}
            onToggle={() => setPopover((p) => (p === "container" ? undefined : "container"))}
            onClose={closePopover}
          />
        ) : null}
        {hasSkills ? (
          <SkillsControl
            store={store}
            skills={work.skills}
            isOpen={popover === "skills"}
            onToggle={() => setPopover((p) => (p === "skills" ? undefined : "skills"))}
            onClose={closePopover}
          />
        ) : null}
        {hasOpenTasks ? (
          <TodoControl
            phases={work.todoPhases}
            closed={closed}
            total={total}
            isOpen={popover === "todo"}
            onToggle={() => setPopover((p) => (p === "todo" ? undefined : "todo"))}
            onClose={closePopover}
          />
        ) : null}
        {hasWorkers ? (
          <SubagentsControl
            store={store}
            scope={work.scope}
            count={work.liveCount}
            isOpen={popover === "subagents"}
            onToggle={() => setPopover((p) => (p === "subagents" ? undefined : "subagents"))}
            onClose={closePopover}
          />
        ) : null}
        {subagent ? null : (
          <GoalControl
            goal={goal}
            isSettled={!isStreaming && sessionState?.isSettled === true}
            hasLoop={!!loop}
            disabled={disabled}
            store={store}
            isOpen={popover === "goal"}
            onToggle={() => setPopover((p) => (p === "goal" ? undefined : "goal"))}
            onClose={closePopover}
          />
        )}
        {loop ? (
          <LoopControl
            loop={loop}
            store={store}
            isOpen={popover === "loop"}
            onToggle={() => setPopover((p) => (p === "loop" ? undefined : "loop"))}
            onClose={closePopover}
          />
        ) : null}
        {subagent ? null : (
          <SideQuestionsControl
            store={store}
            count={work.sideQuestionCount}
            isRunning={work.isSideQuestionRunning}
            isOpen={popover === "sideQuestions"}
            onToggle={() =>
              setPopover((p) => (p === "sideQuestions" ? undefined : "sideQuestions"))
            }
            onClose={closePopover}
            onPick={(recordId) => onPickSideQuestion?.(recordId)}
          />
        )}
        <div ref={freeSpaceRef} className="omp-dock-spacer">
          {statusTexts.length > 0 && !statusWraps ? (
            <StatusLine texts={statusTexts} lineRef={statusLineRef} />
          ) : null}
        </div>

        {isStreaming && tps && !subagent ? (
          <span className="omp-rate">{l10n.t("{0} tok/s", tps.toFixed(0))}</span>
        ) : null}

        <ContextControl
          store={store}
          isOpen={popover === "context"}
          onToggle={() => setPopover((p) => (p === "context" ? undefined : "context"))}
          onClose={closePopover}
        />

        {subagent ? null : (
          <ModesControl
            activeModeToggles={activeModeToggles}
            unavailableModeToggles={unavailableModeToggles}
            // The roster shows whenever the setting is on, also while no advisor can review.
            advisors={sessionState?.advisorEnabled ? sessionState.advisors : undefined}
            loop={loop}
            store={store}
            disabled={disabled}
            isOpen={popover === "modeToggles"}
            onToggle={() => setPopover((p) => (p === "modeToggles" ? undefined : "modeToggles"))}
            onClose={closePopover}
          />
        )}

        {/* An open topic replaces the main turn's Stop with its own while its answer runs. */}
        {sideQuestion?.isRunning ? (
          <button
            key="side-question-stop"
            ref={sideQuestion.stopRef}
            type="button"
            className="omp-send-button"
            data-action="stop"
            onClick={sideQuestion.onStop}
            aria-label={l10n.t("Stop the side question")}
            title={l10n.t("Stop the side question ({0})", "Esc")}
          >
            <Icon name="debug-stop" />
          </button>
        ) : isStreaming && !sideQuestion ? (
          <button
            type="button"
            className="omp-send-button"
            data-action="stop"
            disabled={isNavigating}
            onClick={() => {
              const path = store.viewPath();
              store.sendIntent(
                subagent ? { kind: "cancelSubagent", path } : { kind: "abort", path },
              );
            }}
            aria-label={subagent ? l10n.t("Stop this agent") : l10n.t("Stop generating")}
            title={
              subagent
                ? l10n.t("Stop this agent ({0})", "Esc")
                : l10n.t("Stop generating ({0})", "Esc")
            }
          >
            <Icon name="debug-stop" />
          </button>
        ) : dictationState ? (
          // A click while omp starts cancels the start; once omp transcribes, the stop is already sent.
          <button
            type="button"
            className="omp-send-button"
            data-action={dictationState === "recording" ? "dictating" : undefined}
            disabled={dictationState === "transcribing"}
            onClick={onDictation}
            aria-label={dictationLabel}
            title={dictationLabel}
          >
            {dictationState === "recording" ? <DictationBars /> : <Icon name="loading" spin />}
          </button>
        ) : canDictate ? (
          <button
            type="button"
            className="omp-send-button"
            onClick={onDictation}
            aria-label={l10n.t("Dictate")}
            title={l10n.t("Dictate")}
          >
            <Icon name="mic" />
          </button>
        ) : (
          <button
            type="button"
            className="omp-send-button"
            onClick={onSend}
            disabled={!canSend}
            aria-label={l10n.t("Send message")}
            title={l10n.t("Send message ({0})", "Enter")}
          >
            <Icon name="arrow-up" />
          </button>
        )}
      </div>
      {statusTexts.length > 0 && statusWraps ? (
        <StatusLine texts={statusTexts} lineRef={statusLineRef} below />
      ) : null}
    </>
  );
}
