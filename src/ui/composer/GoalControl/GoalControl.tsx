// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Goal } from "../../../protocol/goal";
import { Icon } from "../../components/Icon/Icon";
import { usePopover } from "../../components/hooks/use-popover";
import type { HostStore } from "../../state/store";
import { formatTokens } from "../ContextRing/ContextRing";
import { StatRow } from "../ContextStatsPopover/ContextStatsPopover";
import { formatDuration } from "../hooks/use-loop-limit";

// How many tokens one click on the budget's plus or minus button adds or removes.
const BUDGET_STEP = 10_000;

// How long after the last plus or minus click omp gets the budget, so several clicks send one change.
const BUDGET_DELAY_MS = 600;

/**
 * What the goal does now: a turn runs or is due, nothing runs until the user acts, a loop
 * decides the next turn, or the goal itself stopped.
 */
type GoalPhase = "running" | "waiting" | "held" | "paused" | "budget-limited";

/**
 * Works out what the goal does now. omp does not say why a goal gets no further turn, so
 * `waiting` names no reason.
 *
 * @param goal the goal omp reports
 * @param isSettled whether omp runs no turn and has none scheduled
 * @param hasLoop whether a loop is on, which keeps omp from continuing the goal
 * @returns the goal's phase
 */
function goalPhase(goal: Goal, isSettled: boolean, hasLoop: boolean): GoalPhase {
  if (goal.status === "paused" || goal.status === "budget-limited") {
    return goal.status;
  }
  if (!isSettled) {
    return "running";
  }

  return hasLoop ? "held" : "waiting";
}

/**
 * Names a phase of the goal.
 *
 * @param phase the phase
 * @returns the name in the display language
 */
function phaseName(phase: GoalPhase): string {
  switch (phase) {
    case "running":
      return l10n.t("Running");
    case "waiting":
      return l10n.t("Waiting");
    case "held":
      return l10n.t("On hold");
    case "paused":
      return l10n.t("Paused");
    case "budget-limited":
      return l10n.t("Budget reached");
  }
}

/**
 * Shows the tokens a goal used, next to its budget when it has one.
 *
 * @param goal the goal omp reports
 * @returns the text, such as `40K` or `40K / 200K`
 */
function tokenUse({ tokensUsed, tokenBudget }: Goal): string {
  return tokenBudget === undefined
    ? formatTokens(tokensUsed)
    : `${formatTokens(tokensUsed)} / ${formatTokens(tokenBudget)}`;
}

/**
 * Edits the goal's token budget without a confirm button. omp acts on every budget it gets, so
 * plus and minus wait for the last click, and a typed number waits for Enter or for the focus
 * to leave the field. Escape in the field drops what was typed.
 *
 * @param goal the goal omp reports
 * @param store sends the new budget
 * @param commitRef receives the function that sends a change that still waits, for the popover
 *   to call when the user closes it
 * @returns the budget field, empty while the goal has no budget
 */
function BudgetField({
  goal,
  store,
  commitRef,
}: {
  goal: Goal;
  store: HostStore;
  commitRef: RefObject<(() => void) | undefined>;
}): ReactNode {
  const [draft, setDraft] = useState(goal.tokenBudget?.toString() ?? "");
  // The latest text, for events that arrive before the next render.
  const draftRef = useRef(draft);
  const sentRef = useRef(draft);
  const timerRef = useRef<number | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);

  // A step never lands on a budget the goal already used, because that would end its work.
  const lowest = (Math.floor(goal.tokensUsed / BUDGET_STEP) + 1) * BUDGET_STEP;
  const canDecrease = Number(draft) > lowest;

  /**
   * Shows a new text and forgets a change that still waited.
   *
   * @param text the text of the field
   */
  const edit = (text: string) => {
    window.clearTimeout(timerRef.current);
    draftRef.current = text;
    setDraft(text);
  };

  /**
   * Sends the budget in the field if it changed; an empty field clears it. Text that is no
   * whole number above zero goes back to the last budget.
   */
  const apply = () => {
    const text = draftRef.current.trim();
    const budget = Number(text);
    const isValid = text === "" || (Number.isSafeInteger(budget) && budget > 0);
    const next = !isValid ? sentRef.current : text && String(budget);
    edit(next);

    // Leaving an unchanged field sends nothing.
    if (next !== sentRef.current) {
      sentRef.current = next;
      store.sendIntent({
        kind: "goal",
        op: "budget",
        goalId: goal.id,
        ...(next ? { tokenBudget: Number(next) } : {}),
      });
    }
  };

  /**
   * Moves the budget by one step and sends it after the last click.
   *
   * @param change the tokens to add, negative to remove
   */
  const step = (change: number) => {
    const budget = Number(draftRef.current) || 0;
    edit(String(Math.max(budget + change, lowest)));
    timerRef.current = window.setTimeout(apply, BUDGET_DELAY_MS);
  };

  // A click outside closes the popover before the field loses the focus.
  useEffect(() => {
    commitRef.current = apply;

    return () => {
      commitRef.current = undefined;
    };
  });

  // A field that goes away with its goal forgets the change.
  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  return (
    <form
      className="omp-goal-budget-field"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          apply();
        }
      }}
    >
      <button
        type="button"
        className="omp-icon-button"
        aria-label={l10n.t("Decrease budget")}
        title={l10n.t("Decrease budget")}
        // A disabled button would lose the focus, and with it the popover's Escape key.
        aria-disabled={!canDecrease}
        onClick={() => {
          if (canDecrease) {
            step(-BUDGET_STEP);
          }
        }}
      >
        <Icon name="remove" />
      </button>
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-label={l10n.t("Token budget")}
        placeholder={l10n.t("No limit")}
        value={draft}
        onChange={(event) => edit(event.currentTarget.value)}
        // The popover closes on Escape and takes the focus away, so the text must go first.
        onKeyDownCapture={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            edit(sentRef.current);
          }
        }}
      />
      {draft ? (
        <button
          type="button"
          className="omp-icon-button omp-goal-budget-clear"
          aria-label={l10n.t("Clear budget")}
          title={l10n.t("Clear budget")}
          onClick={() => {
            // The button goes away with the budget, so the focus moves to the field.
            inputRef.current?.focus();
            edit("");
            apply();
          }}
        >
          <Icon name="close" />
        </button>
      ) : null}
      <button
        type="button"
        className="omp-icon-button"
        aria-label={l10n.t("Increase budget")}
        title={l10n.t("Increase budget")}
        onClick={() => step(BUDGET_STEP)}
      >
        <Icon name="add" />
      </button>
    </form>
  );
}

/**
 * Shows the goal's objective, state and usage, with the actions omp allows in that state.
 *
 * @param goal the goal omp reports
 * @param phase what the goal does now
 * @param store sends the action the user picks
 * @param onClose called on Escape, a click outside or once an action is sent
 * @returns the popover of a session with a goal
 */
function GoalDetails({
  goal,
  phase,
  store,
  onClose,
}: {
  goal: Goal;
  phase: GoalPhase;
  store: HostStore;
  onClose: () => void;
}): ReactNode {
  const commitBudgetRef = useRef<() => void>(undefined);
  const { ref } = usePopover<HTMLDivElement>(() => {
    commitBudgetRef.current?.();
    onClose();
  });

  /**
   * Sends one action and closes, so a second click cannot repeat it.
   *
   * @param op the action
   */
  const act = (op: "continue" | "pause" | "resume" | "drop") => {
    store.sendIntent({ kind: "goal", op });
    onClose();
  };

  return (
    <div
      ref={ref}
      className="omp-popover omp-popover-body omp-goal-popover"
      role="dialog"
      aria-label={l10n.t("Goal")}
      tabIndex={-1}
    >
      <div className="omp-control-header">
        <h2 className="omp-control-title">
          <Icon name="target" />
          {l10n.t("Goal")}
        </h2>
        <span className="omp-control-value">{phaseName(phase)}</span>
        <div className="omp-goal-actions">
          {phase === "waiting" ? (
            <button type="button" className="omp-primary-button" onClick={() => act("continue")}>
              {l10n.t("Continue")}
            </button>
          ) : null}
          {phase === "paused" ? (
            <button type="button" className="omp-primary-button" onClick={() => act("resume")}>
              {l10n.t("Resume")}
            </button>
          ) : (
            <button type="button" className="omp-secondary-button" onClick={() => act("pause")}>
              <Icon name="debug-pause" />
              {l10n.t("Pause")}
            </button>
          )}
          <button
            type="button"
            className="omp-secondary-button omp-stop-button"
            onClick={() => act("drop")}
          >
            <Icon name="debug-stop" />
            {l10n.t("Drop")}
          </button>
        </div>
      </div>

      <p className="omp-goal-objective">{goal.objective}</p>
      <StatRow icon="symbol-numeric" label={l10n.t("Tokens used")} value={tokenUse(goal)} />
      <StatRow
        icon="history"
        label={l10n.t("Time spent")}
        value={formatDuration(goal.timeUsedSeconds * 1000)}
      />
      {/* omp changes the budget only while the goal is not paused. */}
      {phase === "paused" ? null : (
        <div className="omp-goal-budget">
          <StatRow
            icon="dashboard"
            label={l10n.t("Token budget")}
            value={
              <BudgetField key={goal.id} goal={goal} store={store} commitRef={commitBudgetRef} />
            }
          />
        </div>
      )}

      {phase === "held" ? (
        <p className="omp-goal-note">
          {l10n.t("The loop decides the next turn. The goal can go on when the loop ends.")}
        </p>
      ) : phase === "budget-limited" ? (
        <p className="omp-goal-note">
          {l10n.t("Raise the budget, or clear it, to let the goal go on.")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Asks for the objective of a new goal, for `/goal` typed alone in a session without one.
 *
 * @param disabled whether omp is not connected; the text stays until the goal can start
 * @param store sends the command that starts the goal
 * @param onClose called on Escape, a click outside or once the goal is sent
 * @returns the popover of a session without a goal
 */
function NewGoal({
  disabled,
  store,
  onClose,
}: {
  disabled: boolean;
  store: HostStore;
  onClose: () => void;
}): ReactNode {
  const { ref } = usePopover<HTMLDivElement>(onClose);
  const [objective, setObjective] = useState("");
  const trimmed = objective.trim();
  const canStart = !disabled && trimmed !== "";

  /**
   * Starts the goal. `set` keeps an objective such as "show the logs" from reading as a subcommand.
   */
  const start = () => {
    if (canStart) {
      store.sendIntent({ kind: "prompt", text: `/goal set ${trimmed}` });
      onClose();
    }
  };

  return (
    <div
      ref={ref}
      className="omp-popover omp-popover-body omp-goal-popover"
      role="dialog"
      aria-label={l10n.t("New goal")}
      tabIndex={-1}
    >
      <div className="omp-control-header">
        <h2 className="omp-control-title">
          <Icon name="target" />
          {l10n.t("New goal")}
        </h2>
      </div>
      <textarea
        autoFocus
        className="omp-generic-textarea"
        aria-label={l10n.t("Objective")}
        placeholder={l10n.t("What must be true when the goal is done?")}
        value={objective}
        onChange={(event) => setObjective(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            (event.metaKey || event.ctrlKey) &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            start();
          }
        }}
      />
      <p className="omp-goal-note">
        {l10n.t("Not sure how to put it? Send /guided-goal, and the agent asks you.")}
      </p>
      <div className="omp-goal-actions">
        <button type="button" className="omp-primary-button" disabled={!canStart} onClick={start}>
          {l10n.t("Start goal")}
        </button>
      </div>
    </div>
  );
}

/**
 * Keeps the goal's dock button and its popover together. The button shows only while the
 * session has a goal: the tokens it used while it runs, or its state once it needs the user.
 * `/goal` alone opens the popover in both cases, and without a goal it asks for an objective.
 *
 * @param goal the goal omp reports, absent without one
 * @param isSettled whether omp runs no turn and has none scheduled
 * @param hasLoop whether a loop is on
 * @param disabled whether omp is not connected, so no goal can start
 * @param store sends the actions of the popover
 * @param isOpen whether the dock's shared popover state selects the goal
 * @param onToggle toggles the goal popover while closing any other dock popover
 * @param onClose dismisses the popover
 * @returns the goal button and its open popover without a layout wrapper
 */
export function GoalControl({
  goal,
  isSettled,
  hasLoop,
  disabled,
  store,
  isOpen,
  onToggle,
  onClose,
}: {
  goal: Goal | undefined;
  isSettled: boolean;
  hasLoop: boolean;
  disabled: boolean;
  store: HostStore;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
}): ReactNode {
  if (!goal) {
    return isOpen ? <NewGoal disabled={disabled} store={store} onClose={onClose} /> : null;
  }

  // The button is short; its label says the same in words.
  const phase = goalPhase(goal, isSettled, hasLoop);
  const needsUser = phase !== "running" && phase !== "held";
  const label = l10n.t("Goal: {0}. Tokens used: {1}", phaseName(phase), tokenUse(goal));

  return (
    <>
      <button
        type="button"
        className="omp-dock-chip omp-goal-chip"
        data-needs-user={needsUser || undefined}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={onToggle}
      >
        <Icon name="target" />
        <span className="omp-goal-chip-label" aria-hidden>
          {needsUser ? phaseName(phase) : tokenUse(goal)}
        </span>
      </button>
      {isOpen ? <GoalDetails goal={goal} phase={phase} store={store} onClose={onClose} /> : null}
    </>
  );
}
