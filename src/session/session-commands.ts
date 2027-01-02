// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { isTokenBudget, liveGoal } from "../protocol/goal";
import type { HostDelta, ModeToggleId } from "../protocol/host-state";
import type { RpcAvailableSlashCommand, RpcSessionState } from "../protocol/omp";
import type { ThinkingLevelSetting } from "../protocol/thinking";
import { OmpClient, type ResponseDataFor } from "../rpc/client";

/** Manual compaction and handoff can legitimately outlast an ordinary request timeout. */
const MAINTENANCE_TIMEOUT_MS = 5 * 60_000;

/** Automatic naming attempts allowed per session before the extension stops asking. */
const MAX_AUTO_TITLE_ATTEMPTS = 3;

/**
 * Reads Fast mode changes from omp's command output.
 *
 * The other toggles come from the session state instead; see
 * {@link reportsStateMode}. Unrecognized wording leaves the
 * indicator unchanged; explicit slash commands remain available to turn Fast off.
 *
 * @param text the command_output frame's text
 * @returns the toggle id and its new state, or undefined for unrelated output
 */
function parseModeToggleChange(text: string): { id: ModeToggleId; enabled: boolean } | undefined {
  if (text.startsWith("Fast mode enabled.")) {
    return { id: "fast", enabled: true };
  }
  if (text.startsWith("Fast mode disabled.")) {
    return { id: "fast", enabled: false };
  }

  return undefined;
}

/**
 * Tells whether a CLI reply changed a mode that omp reports in `get_state`.
 * omp sends no state update after a slash command, so the reply is the cue to
 * read the state again.
 *
 * @param text the command_output frame's text
 * @returns true for a plan, goal, advisor, extended-context or computer-use change
 */
function reportsStateMode(text: string): boolean {
  return (
    text.startsWith("Plan mode on.") ||
    text.startsWith("Plan mode off.") ||
    text.startsWith("Goal ") ||
    text.startsWith("Advisor ") ||
    text.startsWith("Extended context ") ||
    text.startsWith("Computer use enabled") ||
    text.startsWith("Computer use disabled")
  );
}

/**
 * Identifies CLI replies that report a mode unavailable for the current model
 * or session. These replies disable the control without marking the mode enabled.
 *
 * @param text the command_output frame's text
 * @returns the toggle id reported unavailable, or undefined for unrelated output
 */
function parseModeToggleUnavailable(text: string): ModeToggleId | undefined {
  if (text.startsWith("Computer use is unavailable in this session.")) {
    return "computer";
  }

  return undefined;
}

/**
 * Owns the CLI session state and the model, thinking-level, and compaction
 * commands that change it. Every command re-reads `get_state`, because the
 * CLI emits no update frame for them.
 */
export class SessionCommands {
  #sessionState: RpcSessionState | undefined;
  // Loop events applied so far, so a state read can tell that one arrived while it was pending.
  #loopUpdates = 0;
  // The same for goal events.
  #goalUpdates = 0;
  // The same for pause events.
  #pauseUpdates = 0;
  // Counts the goals that became active, so a state read from before one cannot settle the session.
  #goalStarts = 0;
  // Whether a request to turn the loop on still waits for omp's answer.
  #isEnablingLoop = false;
  /**
   * Mirror of the tracked boolean toggles — see ModeToggleId's doc
   * comment. Every one is set from the session state whenever it arrives, so
   * they survive a webview reload; `fast` also follows its command output
   * between state reads.
   */
  #activeModeToggles = new Set<ModeToggleId>();
  /**
   * Toggles the CLI has reported unavailable for the active model — see
   * parseModeToggleUnavailable. Cleared whenever the model changes,
   * since a fresh model may well support what the old one didn't.
   */
  #unavailableModeToggles = new Set<ModeToggleId>();
  /**
   * The active model's id, tracked only to detect a model change and
   * clear #unavailableModeToggles — availability is model-specific and
   * a stale "unavailable" must not survive switching to a model that
   * supports the toggle.
   */
  #activeModelId: string | undefined;
  #availableCommands: RpcAvailableSlashCommand[] = [];
  /**
   * The session id an automatic-title request is in flight for, if any. It
   * lives here because it is session identity: a fresh state for another
   * session, or one that already carries a name, retires it.
   */
  #autoTitleInFlightFor: string | undefined;
  /**
   * Automatic-title attempts spent per session. Explicit renames by the user
   * or the agent never touch this, so the limit only bounds the extension's
   * own requests.
   */
  #autoTitleAttempts = new Map<string, number>();

  /**
   * Creates a session-command owner.
   *
   * @param client sends commands to the CLI
   * @param isInactive reports whether live session work may still publish
   * @param emit publishes state deltas
   * @param rehydrate rebuilds the transcript after the command settles
   */
  constructor(
    private readonly client: OmpClient,
    private readonly isInactive: () => boolean,
    private readonly emit: (delta: HostDelta) => void,
    private readonly rehydrate: () => Promise<void>,
  ) {}

  /**
   * Returns the current CLI session state.
   *
   * @returns session state, once a connection has read it
   */
  get sessionState(): RpcSessionState | undefined {
    return this.#sessionState;
  }

  /**
   * Returns the tracked enabled mode toggles.
   *
   * @returns enabled toggle ids
   */
  get activeModeToggles(): readonly ModeToggleId[] {
    return Array.from(this.#activeModeToggles);
  }

  /**
   * Returns the toggles the CLI reported unavailable for this model.
   *
   * @returns unavailable toggle ids
   */
  get unavailableModeToggles(): readonly ModeToggleId[] {
    return Array.from(this.#unavailableModeToggles);
  }

  /**
   * Returns the latest advertised slash commands.
   *
   * @returns available slash commands
   */
  get availableCommands(): readonly RpcAvailableSlashCommand[] {
    return this.#availableCommands;
  }

  /**
   * Claims one automatic-title attempt for a session, if any remain.
   *
   * @param sessionId the session an automatic title would name
   * @returns true when the caller may send the request
   */
  tryClaimAutoTitle(sessionId: string): boolean {
    // Refuse a second request while one is already in flight.
    if (this.#autoTitleInFlightFor === sessionId) {
      return false;
    }

    // Spend an attempt only when the session's allowance has room.
    const attempts = this.#autoTitleAttempts.get(sessionId) ?? 0;
    if (attempts >= MAX_AUTO_TITLE_ATTEMPTS) {
      return false;
    }
    this.#autoTitleAttempts.set(sessionId, attempts + 1);
    this.#autoTitleInFlightFor = sessionId;

    return true;
  }

  /**
   * Retires the in-flight claim, optionally only when it belongs to a session.
   *
   * @param sessionId the session the claim must belong to, when it matters
   */
  releaseAutoTitle(sessionId?: string): void {
    if (sessionId === undefined || this.#autoTitleInFlightFor === sessionId) {
      this.#autoTitleInFlightFor = undefined;
    }
  }

  /**
   * Replaces the advertised slash commands.
   *
   * @param commands the latest advertised commands
   */
  setAvailableCommands(commands: RpcAvailableSlashCommand[]): void {
    this.#availableCommands = commands;
    this.emit({ kind: "availableCommands", value: commands });
  }

  /**
   * Stores a fresh sessionState and reconciles the mode toggles against
   * the fields omp reports, which win over whatever the command output last
   * recorded. The advisor counts as on only while an advisor has a live model.
   *
   * @param sessionState the fresh state from get_state
   */
  apply(sessionState: RpcSessionState): void {
    if (this.isInactive()) {
      return;
    }

    // A renamed session, or a different one, settles any title request in flight.
    if (
      this.#autoTitleInFlightFor &&
      (this.#autoTitleInFlightFor !== sessionState.sessionId || sessionState.sessionName)
    ) {
      this.#autoTitleInFlightFor = undefined;
    }
    this.#sessionState = sessionState;
    this.emit({ kind: "sessionState", value: sessionState });
    // Older omp releases omit these fields, so they may be absent at runtime.
    this.#setToggle("plan", sessionState.planModeEnabled === true);
    this.#setToggle("fast", sessionState.fastModeEnabled === true);
    this.#setToggle(
      "advisor",
      sessionState.advisorEnabled === true &&
        sessionState.advisors?.some((advisor) => advisor.model) === true,
    );
    this.#setToggle("extendedContext", sessionState.extendedContextEnabled === true);
    this.#setToggle("computer", sessionState.computerActive === true);
    this.#setToggle("loop", !!sessionState.loop);
    this.#resetUnavailableToggles(sessionState.model?.id);
  }

  /**
   * Publishes the idle state of a session whose work was interrupted.
   *
   * @returns resolves once the interrupted state is published
   */
  markInterrupted(): void {
    // Interrupted work never settles, so it cannot keep the claim.
    this.#autoTitleInFlightFor = undefined;
    if (!this.#sessionState) {
      return;
    }
    this.#sessionState = {
      ...this.#sessionState,
      isStreaming: false,
      isCompacting: false,
      queuedMessageCount: 0,
      queuedMessages: { steering: [], followUp: [], liveSteered: 0 },
      hasPendingAsyncWork: false,
      isSettled: true,
      // The loop lives in the omp process, so it ends with it.
      loop: null,
      // omp saves the goal, but nothing works on it until a restart reads it again.
      goal: null,
      // The pause also ends with the omp process.
      paused: false,
    };
    this.emit({ kind: "sessionState", value: this.#sessionState });
    this.#setToggle("loop", false);
  }

  /**
   * Fetches get_state and publishes the resulting session state.
   *
   * Dedicated session, model and thinking-level RPC commands emit no
   * session_info_update or config_update frame, so their callers must
   * request the resulting state explicitly.
   *
   * A response and a later loop event can arrive in one chunk, and the event is
   * then handled first. omp reports every loop, goal and pause change with an event, so an
   * event that arrived during the read wins over the same field in the response. A goal
   * that became active meanwhile also keeps the session unsettled.
   *
   * @returns resolves once the fresh state has been emitted
   */
  async refresh(): Promise<void> {
    const loopUpdates = this.#loopUpdates;
    const goalUpdates = this.#goalUpdates;
    const goalStarts = this.#goalStarts;
    const pauseUpdates = this.#pauseUpdates;
    const sessionState = await this.client.send({ type: "get_state" });
    this.apply({
      ...sessionState,
      ...(loopUpdates === this.#loopUpdates ? {} : { loop: this.#sessionState?.loop ?? null }),
      ...(goalUpdates === this.#goalUpdates ? {} : { goal: this.#sessionState?.goal ?? null }),
      ...(goalStarts === this.#goalStarts ? {} : { isSettled: false }),
      ...(pauseUpdates === this.#pauseUpdates
        ? {}
        : { paused: this.#sessionState?.paused ?? false }),
    });
  }

  /**
   * Applies the loop state omp reports in an event.
   *
   * @param loop the loop, or null once it ended
   */
  applyLoop(loop: RpcSessionState["loop"]): void {
    if (this.#sessionState) {
      this.#loopUpdates++;
      this.apply({ ...this.#sessionState, loop });
    }
  }

  /**
   * Applies the pause omp reports in an event.
   *
   * @param paused whether the user's pause is on
   */
  applyPaused(paused: boolean): void {
    if (this.#sessionState) {
      this.#pauseUpdates++;
      this.apply({ ...this.#sessionState, paused });
    }
  }

  /**
   * Applies the goal state omp reports in an event.
   *
   * A goal that becomes active usually gets a turn at once, so the session stops counting as
   * settled until omp says so again. Otherwise the goal would show as waiting for a moment.
   *
   * @param goal the goal state, or null without a goal
   */
  applyGoal(goal: RpcSessionState["goal"]): void {
    if (!this.#sessionState) {
      return;
    }
    const previous = liveGoal(this.#sessionState.goal);
    const next = liveGoal(goal);
    const isStarting =
      next?.status === "active" && (previous?.status !== "active" || previous.id !== next.id);
    this.#goalUpdates++;
    if (isStarting) {
      this.#goalStarts++;
    }
    this.apply({ ...this.#sessionState, goal, ...(isStarting ? { isSettled: false } : {}) });
  }

  /**
   * Pauses, resumes or drops the goal, then reads whether omp starts a turn for it.
   *
   * @param op the change to make
   * @returns resolves once omp made the change and its state is published
   */
  async changeGoal(op: "pause" | "resume" | "drop"): Promise<void> {
    await this.client.send({ type: "goal", op });
    await this.refresh();
  }

  /**
   * Changes the token budget of a goal. omp's command names no goal, so a late change for a goal
   * that ended or was replaced must send nothing. omp also refuses it once the goal is paused.
   *
   * @param goalId the goal the user changed
   * @param tokenBudget the new budget, absent for no limit; it comes from the untrusted webview
   * @returns resolves with true once omp took the budget, or with false when nothing is sent
   */
  async setGoalBudget(goalId: string, tokenBudget?: number): Promise<boolean> {
    const goal = liveGoal(this.#sessionState?.goal);
    if (
      goal?.id !== goalId ||
      goal.status === "paused" ||
      (tokenBudget !== undefined && !isTokenBudget(tokenBudget))
    ) {
      return false;
    }
    await this.client.send({
      type: "prompt",
      message: `/goal budget ${tokenBudget ?? "off"}`,
      streamingBehavior: "followUp",
    });

    return true;
  }

  /**
   * What the loop does with the next prompt. A loop being turned on already counts as waiting,
   * because omp handles its `/loop` before any prompt sent after it.
   *
   * @returns the loop's state, or undefined while no loop is on or being turned on
   */
  get loopState(): NonNullable<RpcSessionState["loop"]>["state"] | undefined {
    return this.#sessionState?.loop?.state ?? (this.#isEnablingLoop ? "waiting" : undefined);
  }

  /**
   * Turns loop mode on without a limit; the next prompt becomes the one that repeats.
   *
   * omp ends a loop that is already on when it gets `/loop` alone, so a repeated or
   * late request must send nothing. omp reports the new loop before it answers.
   *
   * @returns resolves once omp answered, or at once when the loop is on or being turned on
   */
  async enableLoop(): Promise<void> {
    if (this.#sessionState?.loop || this.#isEnablingLoop) {
      return;
    }
    this.#isEnablingLoop = true;
    try {
      await this.client.send({ type: "prompt", message: "/loop", streamingBehavior: "followUp" });
    } finally {
      this.#isEnablingLoop = false;
    }
  }

  /**
   * Clears every session-scoped mode toggle.
   */
  clearToggles(): void {
    this.#activeModeToggles.clear();
    this.emit({ kind: "activeModeToggles", value: [] });
  }

  /**
   * Applies the mode feedback carried by one command output frame.
   *
   * @param text the command output text
   * @returns true when the reply changed a mode that only `get_state` reports
   */
  applyModeOutput(text: string): boolean {
    const change = parseModeToggleChange(text);
    if (change) {
      this.#setToggle(change.id, change.enabled);
    }

    // A reported no-op disables the toggle's control instead of showing it on.
    const unavailable = parseModeToggleUnavailable(text);
    if (unavailable) {
      this.#setToggleUnavailable(unavailable);
    }

    return reportsStateMode(text);
  }

  /**
   * Manually compacts the transcript through one blocking command. omp reports
   * the compaction through its manual compaction events, which drive the busy
   * state and history reload for every way a compaction starts.
   *
   * @param customInstructions optional instructions to guide the compaction
   * @returns the compact command's result
   */
  async compact(customInstructions?: string): Promise<ResponseDataFor<"compact">> {
    return this.client.send(
      { type: "compact", customInstructions },
      { timeoutMs: MAINTENANCE_TIMEOUT_MS },
    );
  }

  /**
   * Hands the conversation off in place: omp writes a handoff document and
   * commits it as the compaction summary of the current session. omp reports
   * no progress events for a handoff, so its one blocking round-trip drives
   * the busy state, and it rehydrates afterward because the compaction changes
   * which entries the transcript shows.
   *
   * @param customInstructions optional focus for the handoff document
   * @returns the saved document's path, or null when omp cancelled the handoff
   */
  async handoff(customInstructions?: string): Promise<ResponseDataFor<"handoff">> {
    return this.#maintain(
      async () =>
        this.client.send(
          { type: "handoff", customInstructions },
          { timeoutMs: MAINTENANCE_TIMEOUT_MS },
        ),
      (result) => result !== null,
    );
  }

  /**
   * Saves a handoff brief without calling a model. omp leaves the session
   * unchanged, so there is no busy state and the transcript stays as it is.
   *
   * @returns the saved brief's path, or null when the session has no recorded task
   */
  async saveLocalHandoff(): Promise<ResponseDataFor<"handoff">> {
    return this.client.send({ type: "handoff", local: true });
  }

  /**
   * Runs one blocking history-rewriting request behind the busy state, and
   * rebuilds the transcript when the request changed the session history.
   *
   * @param request sends the blocking command
   * @param changedHistory reports whether the result rewrote the history
   * @returns the command's result
   */
  async #maintain<T>(
    request: () => Promise<T>,
    changedHistory: (result: T) => boolean,
  ): Promise<T> {
    // Show the busy state without inventing a separate flag.
    if (this.#sessionState) {
      this.apply({ ...this.#sessionState, isCompacting: true });
    }
    try {
      const result = await request();
      if (changedHistory(result)) {
        await this.refresh();
        await this.rehydrate();
      }

      return result;
    } finally {
      // Release the busy state even when the request failed.
      if (this.#sessionState?.isCompacting) {
        this.apply({ ...this.#sessionState, isCompacting: false });
      }
    }
  }

  /**
   * Blocks on the model registry's background refresh, matching what the CLI
   * itself does before answering get_available_models — a freshly-started
   * session's catalog may not be warm yet.
   *
   * @returns the available models
   */
  async getAvailableModels(): Promise<ResponseDataFor<"get_available_models">["models"]> {
    const data = await this.client.send({ type: "get_available_models" });

    return data.models;
  }

  /**
   * Reads which models hold a role, such as `default` or `slow`.
   *
   * @returns every model omp's own picker lists, with the roles it holds
   */
  async getModelRoles(): Promise<ResponseDataFor<"get_model_picker">["rows"]> {
    // omp returns only the first rows unless told otherwise, and a role can sit on any model.
    const data = await this.client.send({
      type: "get_model_picker",
      limit: Number.MAX_SAFE_INTEGER,
    });

    return data.rows;
  }

  /**
   * Sets the model for the current session and re-reads the resulting state.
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
    // The declared level type is const-enum-backed; the wire accepts these strings.
    await this.client.send({
      type: "set_model",
      provider,
      modelId,
      ...(thinkingLevel ? { thinkingLevel: thinkingLevel as never } : {}),
    });
    await this.refresh();
  }

  /**
   * Cycles to the next model and refreshes the session state.
   *
   * The cycle_model RPC command has no direction argument, so cycling
   * always moves forward.
   *
   * @returns the new model, or null when there is nothing to cycle to
   */
  async cycleModel(): Promise<ResponseDataFor<"cycle_model">> {
    const data = await this.client.send({ type: "cycle_model" });
    await this.refresh();

    return data;
  }

  /**
   * Sets a known thinking level and refreshes the session state.
   *
   * omp accepts unchecked strings without an error but can leave
   * thinkingLevel undefined. Callers must select a supported value.
   *
   * @param level a level the picker itself enumerated
   * @returns resolves once the state has been refreshed
   */
  async setThinkingLevel(level: ThinkingLevelSetting): Promise<void> {
    // The declared level type is const-enum-backed; the wire accepts these strings.
    await this.client.send({ type: "set_thinking_level", level: level as never });
    await this.refresh();
  }

  /**
   * Cycles from off to auto through the model's supported efforts, then wraps.
   *
   * The CLI can return "off" or "auto" despite its declared Effort response
   * type, so the result includes those wire values.
   *
   * @returns the new level, or null when the model has no reasoning support
   */
  async cycleThinkingLevel(): Promise<{ level: ThinkingLevelSetting } | null> {
    // The CLI can genuinely return "off" or "auto" despite the declared effort type.
    const data = (await this.client.send({ type: "cycle_thinking_level" })) as {
      level: ThinkingLevelSetting;
    } | null;
    await this.refresh();

    return data;
  }

  /**
   * Updates one tracked toggle and emits the new set, only when it actually
   * changed the set's membership.
   *
   * @param id the toggle being updated
   * @param enabled its new state
   */
  #setToggle(id: ModeToggleId, enabled: boolean): void {
    if (this.#activeModeToggles.has(id) === enabled) {
      return;
    }
    if (enabled) {
      this.#activeModeToggles.add(id);
    } else {
      this.#activeModeToggles.delete(id);
    }
    this.emit({ kind: "activeModeToggles", value: Array.from(this.#activeModeToggles) });
  }

  /**
   * Marks a toggle unavailable for the active model and emits the new set, only
   * when it actually changed the set's membership.
   *
   * @param id the toggle reported unavailable
   */
  #setToggleUnavailable(id: ModeToggleId): void {
    if (this.#unavailableModeToggles.has(id)) {
      return;
    }
    this.#unavailableModeToggles.add(id);
    this.emit({ kind: "unavailableModeToggles", value: Array.from(this.#unavailableModeToggles) });
  }

  /**
   * Clears model-specific unavailability after a model change.
   *
   * @param modelId the newly active model id
   */
  #resetUnavailableToggles(modelId: string | undefined): void {
    if (modelId === this.#activeModelId) {
      return;
    }
    this.#activeModelId = modelId;
    if (this.#unavailableModeToggles.size === 0) {
      return;
    }
    this.#unavailableModeToggles.clear();
    this.emit({ kind: "unavailableModeToggles", value: [] });
  }
}
