// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { randomUUID } from "node:crypto";
import { RpcCommandError } from "../protocol/errors";
import type { HostDelta, QueuedPrompt } from "../protocol/host-state";
import type {
  ImageContent,
  RpcAvailableSlashCommand,
  RpcCommand,
  RpcSessionState,
} from "../protocol/omp";
import type { ConversationIntent, ConversationMessage } from "../protocol/webview-messages";
import type { ResponseDataFor } from "../rpc/client";

/**
 * A follow-up prompt queued locally while an agent turn runs. Held here
 * (not in omp) because omp's RPC neither lists nor removes queued
 * messages; flushed one per turn boundary so each follow-up gets its own
 * answer.
 */
interface PendingQueuedPrompt {
  // Local id used to remove or promote this queued follow-up.
  id: string;
  // Prompt text sent when this item reaches the queue head.
  text: string;
  // Images submitted with the prompt.
  images?: ImageContent[];
  // Optimistic webview echo settled when delivery completes.
  echoId?: string;
}

/**
 * One queued or steered delivery waiting to learn whether it started an agent turn.
 */
interface PendingPromptResult {
  // Session generation that sent the prompt.
  generation: number;
  // A local result that arrived while steering still held the queue open.
  local: boolean;
}

/**
 * One prompt whose authoritative user row has not been matched yet.
 */
interface PendingEcho {
  // Optimistic webview echo awaiting settlement.
  echoId?: string;
  // Whether the CLI accepted the prompt and will emit a user row.
  admitted: boolean;
}

/**
 * One continue-shortcut resume and what omp reported while its steering
 * window held the queue: the frames of one stdout chunk all arrive before the
 * resume learns it was acknowledged.
 */
interface ResumeHandoff {
  // Session generation that sent the resume.
  generation: number;
  // The continued run started inside the window, so its agent_end is the resume's.
  runStarted: boolean;
  // The continued run's yielded agent_end arrived inside the window and flushed nothing.
  runEnded: boolean;
  // A session_settled arrived inside the window before any run started.
  settled: boolean;
}

/**
 * Reports whether text invokes one of omp's builtin slash commands. omp names
 * a command by the text between the leading `/` and the first space or colon,
 * and runs a builtin at once even while a turn is in flight.
 *
 * @param text the submitted prompt text
 * @param commands the commands omp advertises
 * @returns true when the text starts with a builtin command or one of its aliases
 */
function isBuiltinCommand(text: string, commands: readonly RpcAvailableSlashCommand[]): boolean {
  const name = /^\/([^\s:]+)/.exec(text)?.[1];
  if (name === undefined) {
    return false;
  }

  return commands.some(
    (command) =>
      command.source === "builtin" && (command.name === name || command.aliases?.includes(name)),
  );
}

/**
 * Owns locally queued follow-ups, steering handoff, and optimistic echo
 * correlation for prompts. It never decides policy: it asks the CLI and
 * reports back which echo settled.
 *
 * A prompt that arrives during a turn is held here (not in omp) because omp's
 * RPC neither lists nor removes queued messages; it is flushed one per turn
 * boundary so each follow-up gets its own answer.
 */
export class PromptQueue {
  // Follow-up prompts waiting for a turn boundary.
  #queue: PendingQueuedPrompt[] = [];
  // Submitted prompts waiting for their authoritative user rows.
  #echoes = new Map<string, PendingEcho>();
  // User rows waiting to be matched to admitted prompts.
  #unmatchedUserRows = 0;
  // Session generation used to retire asynchronous work from an old session.
  #generation = 0;
  // Steers in flight and their unsettled optimistic echoes.
  #steering = new Set<{ echoId?: string }>();
  // Queue deliveries waiting to learn whether a local command started an agent turn.
  #pendingPromptResults = new Map<string, PendingPromptResult>();
  // The latest resume still waiting to deliver the queue; omp can admit it and then skip the run.
  #resumeAwaitingRun: ResumeHandoff | undefined;

  /**
   * Creates a prompt queue bound to the current connection.
   *
   * @param send sends a prompt command to the CLI
   * @param isReady reports whether prompts can be admitted
   * @param isStreaming reports whether a turn is in flight
   * @param isInactive reports whether session work can still publish
   * @param abort stops the running turn
   * @param emit publishes queue and streaming deltas
   * @param outbound publishes one-off webview messages
   * @param commands returns the slash commands omp advertises
   * @param resume asks omp to continue the agent without a new message
   * @param continueShortcuts returns the texts omp treats as its continue shortcut
   * @param isSettled asks omp whether the session is settled now
   * @param loopState reports the state of omp's loop, absent while no loop is on
   * @param isGoalActive reports whether omp works on a goal
   */
  constructor(
    // Sends prompt commands to the CLI.
    private readonly send: (
      command: Extract<RpcCommand, { type: "prompt" }> & { id: string },
    ) => Promise<ResponseDataFor<"prompt">>,
    // Reports whether the connection can accept prompts.
    private readonly isReady: () => boolean,
    // Reports whether an agent turn is in progress.
    private readonly isStreaming: () => boolean,
    // Reports whether the session can no longer publish work.
    private readonly isInactive: () => boolean,
    // Stops the running agent turn.
    private readonly abort: () => Promise<void>,
    // Publishes queue and streaming state changes.
    private readonly emit: (delta: HostDelta) => void,
    // Sends one-off messages to the webview.
    private readonly outbound: (message: ConversationMessage) => void,
    // Returns the slash commands omp currently advertises.
    private readonly commands: () => readonly RpcAvailableSlashCommand[],
    // Continues the agent without a new message, interrupting a running turn.
    private readonly resume: () => Promise<void>,
    // Returns the texts that, sent alone, continue the agent instead of prompting.
    private readonly continueShortcuts: () => readonly string[],
    // Asks omp whether the session is settled now, idle with nothing pending.
    private readonly isSettled: () => Promise<boolean>,
    // Reports the state of the loop, absent while no loop is on.
    private readonly loopState: () => NonNullable<RpcSessionState["loop"]>["state"] | undefined,
    // Reports whether omp works on a goal.
    private readonly isGoalActive: () => boolean,
  ) {}

  /**
   * Returns the queued follow-ups as the webview renders them.
   *
   * @returns queued prompt identity and text
   */
  snapshot(): QueuedPrompt[] {
    return this.#queue.map(({ id, text }) => ({ id, text }));
  }

  /**
   * True while a steer is aborting the running turn and delivering the steered
   * prompt: the aborted turn's terminal agent_end must not flush queued
   * follow-ups into that handoff.
   *
   * @returns true while a steer aborts the running turn
   */
  isSteering(): boolean {
    return this.#steering.size > 0;
  }

  /**
   * Reports whether any submitted prompt still awaits its user row.
   *
   * @returns true when echo correlation is outstanding
   */
  hasPendingEchoes(): boolean {
    return this.#echoes.size > 0;
  }

  /**
   * Applies a prompt intent: steer now, queue as a follow-up, or send directly.
   *
   * Builtin slash commands go to the CLI at once, even during a turn: omp runs
   * them next to the turn. Cmd/Ctrl+Enter steers other text immediately
   * (interrupts any running turn, except in a loop or a goal). Everything else is a follow-up: queued
   * locally and delivered one-at-a-time, each after the prior turn ends.
   *
   * @param intent the prompt intent from the webview
   * @param options `literal` sends the text even when it matches omp's continue shortcut
   * @returns resolves once the prompt has been delivered or queued
   */
  async submit(
    intent: Extract<ConversationIntent, { kind: "prompt" }>,
    options?: { literal?: boolean },
  ): Promise<void> {
    // Reject prompts until the CLI can admit them.
    if (!this.isReady()) {
      if (intent.echoId) {
        this.outbound({ kind: "promptSettled", echoId: intent.echoId });
      }
      throw new Error("OMP connection is not ready for prompts");
    }

    // omp's continue shortcut resumes the agent and shows no user message.
    if (
      !options?.literal &&
      !intent.images?.length &&
      this.continueShortcuts().includes(intent.text)
    ) {
      if (intent.echoId) {
        this.outbound({ kind: "promptSettled", echoId: intent.echoId });
      }
      await this.resumeAgent();
      return;
    }

    // omp runs a builtin command at once, next to the running turn, so it
    // neither waits in the queue nor stops the turn. A prompt the command
    // passes on to the model keeps the steer or follow-up the user chose.
    if (this.isStreaming() && isBuiltinCommand(intent.text, this.commands())) {
      await this.sendPrompt(
        {
          id: randomUUID(),
          type: "prompt",
          message: intent.text,
          images: intent.images,
          streamingBehavior: intent.steer ? "steer" : "followUp",
        },
        intent.echoId,
      );
      return;
    }

    // Cmd/Ctrl+Enter steers the typed text immediately. A running turn
    // is stopped first: steer means take over now, not queue behind the
    // current answer.
    if (intent.steer) {
      if (this.isStreaming()) {
        await this.#steerNow(intent.text, intent.images, intent.echoId);
        return;
      }
      await this.sendPrompt(
        {
          id: randomUUID(),
          type: "prompt",
          message: intent.text,
          images: intent.images,
          streamingBehavior: "steer",
        },
        intent.echoId,
      );
      return;
    }

    // A follow-up queues while a turn is in flight (the same predicate the
    // snapshot exposes as isStreaming, so host and webview agree on where the
    // message's immediate home is: strip vs transcript), and during a steer or
    // resume handoff, so it stays behind the follow-ups the handoff holds.
    if (this.isStreaming() || this.isSteering()) {
      this.#queue.push({
        id: randomUUID(),
        text: intent.text,
        images: intent.images,
        echoId: intent.echoId,
      });
      this.#emitQueue();
      return;
    }

    // Send the follow-up immediately when no turn is running.
    await this.sendPrompt(
      {
        id: randomUUID(),
        type: "prompt",
        message: intent.text,
        images: intent.images,
        streamingBehavior: "followUp",
      },
      intent.echoId,
    );
  }

  /**
   * Drops one queued follow-up and settles its optimistic echo.
   *
   * @param id the queued prompt id
   */
  remove(id: string): void {
    // Settle the removed prompt's optimistic echo.
    const item = this.#queue.find((queued) => queued.id === id);
    if (item?.echoId) {
      this.outbound({ kind: "promptSettled", echoId: item.echoId });
    }

    // Remove the prompt and publish the remaining queue.
    this.#queue = this.#queue.filter((queued) => queued.id !== id);
    this.#emitQueue();
  }

  /**
   * Promotes one queued follow-up into an immediate steer. Steer a queued row
   * = stop the current turn and run this one now, or join the turn in a loop or a goal.
   *
   * @param id the queued prompt id
   * @param echoId the echo to settle for the steered delivery
   * @returns resolves once the steer has been delivered
   */
  async steer(id: string, echoId?: string): Promise<void> {
    // Find the queued prompt before changing the queue.
    const item = this.#queue.find((queued) => queued.id === id);
    if (!item) {
      return;
    }

    // Remove the prompt before delivering it as a steer.
    this.#queue = this.#queue.filter((queued) => queued.id !== id);
    this.#emitQueue();
    await this.#steerNow(item.text, item.images, echoId ?? item.echoId);
  }

  /**
   * Delivers the follow-ups a loop without a prompt held, once that loop ended. Ending a loop
   * starts no turn, so without a running one no agent_end would deliver them.
   */
  releaseHeld(): void {
    this.#advanceAfterLocalDelivery(this.#generation);
  }

  /**
   * Delivers the oldest queued follow-up as its own prompt, fired once per
   * terminal turn boundary so each queued message gets its own answer. A local
   * command that starts no turn immediately advances the following item. Failed
   * deliveries return to the queue unless a timeout leaves their outcome unknown.
   *
   * A loop that waits for its prompt or is paused takes the next one as its own, so
   * follow-ups wait until the user sends one or ends the loop.
   */
  flushNext(): void {
    const loopState = this.loopState();
    if (loopState === "waiting" || loopState === "paused") {
      return;
    }

    // Retain the session generation and remove the next follow-up.
    const generation = this.#generation;
    const item = this.#queue.shift();
    if (!item) {
      return;
    }

    const id = randomUUID();
    this.#pendingPromptResults.set(id, { generation, local: false });

    // Send the prompt and restore it only if its session is still active.
    this.#emitQueue();
    void this.sendPrompt(
      {
        id,
        type: "prompt",
        message: item.text,
        images: item.images,
        streamingBehavior: "followUp",
      },
      item.echoId,
    ).then(
      (result) => {
        this.#settleDeliveryAcknowledgement(id, generation, result);
      },
      (error: unknown) => {
        this.#pendingPromptResults.delete(id);
        // A timeout does not cancel CLI admission, so replaying it could duplicate the prompt.
        if (
          generation !== this.#generation ||
          this.isInactive() ||
          (error instanceof RpcCommandError && error.code === "request_timeout")
        ) {
          return;
        }

        // A rejected delivery keeps its place at the head of the queue.
        this.#queue.unshift(item);
        this.#emitQueue();
      },
    );
  }

  /**
   * Sends a prompt and tracks its user-row delivery independently of content
   * transformations.
   *
   * @param command the CLI prompt command
   * @param echoId the view's optimistic echo, if one exists
   * @returns the CLI's prompt acknowledgement
   */
  async sendPrompt(
    command: Extract<RpcCommand, { type: "prompt" }> & { id: string },
    echoId?: string,
  ): Promise<ResponseDataFor<"prompt">> {
    // Track the optimistic echo until the CLI admits or rejects the prompt.
    const echo: PendingEcho = { echoId, admitted: false };
    this.#echoes.set(command.id, echo);
    try {
      // Let the CLI distinguish a local command from an admitted agent prompt.
      if (!this.isReady()) {
        throw new Error("OMP connection is not ready for prompts");
      }
      const result = await this.send(command);

      // Ignore acknowledgements for an echo retired by a session change.
      if (this.#echoes.get(command.id) !== echo) {
        return result;
      }

      // omp returns explicit agentInvoked for builtins; ordinary prompt
      // admission has no data. Builtins can start work (such as retry) without
      // adding a new user row.
      if (result?.agentInvoked !== undefined) {
        this.settleEcho(command.id);
      } else {
        echo.admitted = true;
        this.#reconcileEchoes();
      }

      return result;
    } catch (error) {
      // Retire local delivery tracking even when a timeout leaves CLI execution uncertain.
      if (this.#echoes.get(command.id) === echo) {
        this.settleEcho(command.id);
      }
      throw error;
    }
  }

  /**
   * Retires a correlated echo and lets later admitted prompts claim their user
   * rows.
   *
   * @param id the completed or rejected CLI prompt command
   */
  settleEcho(id: string): void {
    // Remove the echo and notify the view when it has a local presentation.
    const echo = this.#echoes.get(id);
    this.#echoes.delete(id);
    if (echo?.echoId) {
      this.outbound({ kind: "promptSettled", echoId: echo.echoId });
    }

    // Removing a local command can unblock a later prompt whose row already arrived.
    this.#reconcileEchoes();
  }

  /**
   * Settles a queued or steered prompt result without treating it as a turn boundary.
   *
   * @param id the prompt command id
   * @param agentInvoked whether the prompt started an agent turn
   */
  settlePromptResult(id: string, agentInvoked: boolean | undefined): void {
    const pending = this.#pendingPromptResults.get(id);
    if (pending === undefined) {
      return;
    }

    // A local steer result can precede its own acknowledgement; retain it for
    // the handoff's continuation, which closes the steering window first.
    if (agentInvoked === false && this.isSteering()) {
      pending.local = true;
      return;
    }
    this.#pendingPromptResults.delete(id);
    if (agentInvoked === false) {
      this.#advanceAfterLocalDelivery(pending.generation);
    }
  }

  /**
   * Records one authoritative user row for the oldest admitted echo.
   */
  noteUserRow(): void {
    // Match the new user row to any admitted prompt.
    this.#unmatchedUserRows++;
    this.#reconcileEchoes();
  }

  /**
   * Drops prompt correlations that belonged to a replaced transcript.
   */
  resetEchoes(): void {
    // Drop all correlations tied to the previous transcript.
    this.#echoes.clear();
    this.#pendingPromptResults.clear();
    this.#unmatchedUserRows = 0;
  }

  /**
   * Settles every outstanding echo and drops the queue without replaying it.
   */
  interrupt(): void {
    // Invalidate in-flight work and settle steers waiting for an abort.
    this.#generation++;
    for (const steer of this.#steering) {
      if (steer.echoId) {
        this.outbound({ kind: "promptSettled", echoId: steer.echoId });
      }
    }
    this.#steering.clear();

    // Settle submitted prompt echoes before dropping their correlations.
    for (const echo of this.#echoes.values()) {
      if (echo.echoId) {
        this.outbound({ kind: "promptSettled", echoId: echo.echoId });
      }
    }
    this.resetEchoes();

    // Settle queued prompt echoes and publish the empty queue.
    for (const prompt of this.#queue) {
      if (prompt.echoId) {
        this.outbound({ kind: "promptSettled", echoId: prompt.echoId });
      }
    }
    this.#queue = [];
    this.#emitQueue();
  }

  /**
   * Delivers text as a steer with hard-interrupt semantics. omp injects a
   * steer only at the next agent-loop boundary — a tool-free turn would run
   * to completion first — so "steer now" aborts the running turn and sends
   * the prompt with steer behavior: if the abort has settled, it starts a
   * fresh turn; if not, omp queues it via the steer path and drains it
   * right after the abort. An abort failure is tolerated: the steer prompt
   * still lands (queued by omp while the old turn dies or fresh when idle).
   * The aborted turn's terminal boundary must not flush queued follow-ups
   * into this handoff, so follow-up delivery waits for the steering window to close.
   *
   * A loop is the exception: omp reads an abort as "pause the loop and forget its
   * prompt". So there the steer goes out without an abort: a running loop keeps its
   * prompt, and a loop that needs one takes the steer without reporting a pause.
   * An active goal is the other exception, because an abort pauses it.
   *
   * @param text the prompt to steer into the running turn
   * @param images images attached to the prompt
   * @param echoId the view's optimistic echo, if one exists
   * @returns resolves after the steer is delivered or its session is retired
   */
  async #steerNow(
    text: string,
    images: ImageContent[] | undefined,
    echoId?: string,
  ): Promise<void> {
    // In a loop or a goal, only Stop may abort.
    if (this.loopState() !== undefined || this.isGoalActive()) {
      await this.sendPrompt(
        { id: randomUUID(), type: "prompt", message: text, images, streamingBehavior: "steer" },
        echoId,
      );

      return;
    }
    // The aborted turn's terminal boundary must not flush queued follow-ups
    // into this handoff, hence the steering window.
    const generation = this.#generation;
    const steer = { echoId };
    this.#steering.add(steer);
    try {
      // Wait for the abort, but do not send a steer from an old session.
      await this.abort().catch(() => undefined);
      if (generation !== this.#generation) {
        return;
      }

      // Transfer echo tracking to the submitted prompt.
      steer.echoId = undefined;
      const id = randomUUID();
      this.#pendingPromptResults.set(id, { generation, local: false });
      let result: ResponseDataFor<"prompt">;
      try {
        result = await this.sendPrompt(
          {
            id,
            type: "prompt",
            message: text,
            images,
            streamingBehavior: "steer",
          },
          echoId,
        );
      } catch (error) {
        this.#pendingPromptResults.delete(id);
        // The abort's agent_end was held for this steer, so a failed steer delivers the queue itself.
        this.#steering.delete(steer);
        this.#advanceAfterLocalDelivery(generation);
        throw error;
      }

      // Retire this handoff before a local acknowledgement advances the queue.
      this.#steering.delete(steer);
      this.#settleDeliveryAcknowledgement(id, generation, result);
    } finally {
      // Retire only this steer so concurrent handoffs remain tracked.
      this.#steering.delete(steer);
    }
  }

  /**
   * Notes that an agent run started. Outside a resume's steering window, the
   * run's own agent_end delivers the queue; inside it, the resume keeps the
   * marker so a run that also ends inside the window is not lost.
   */
  noteRunStarted(): void {
    const resume = this.#resumeAwaitingRun;
    if (resume !== undefined && this.isSteering()) {
      resume.runStarted = true;
      return;
    }
    this.#resumeAwaitingRun = undefined;
  }

  /**
   * Notes a yielded agent_end that the steering window kept from flushing. If
   * it ends the resume's continued run, the resume delivers the queue once
   * the window closes.
   */
  noteHeldRunEnd(): void {
    const resume = this.#resumeAwaitingRun;
    if (resume?.runStarted) {
      resume.runEnded = true;
    }
  }

  /**
   * Delivers the queue when omp settled after an admitted resume that never
   * started a run: no agent_end follows such a resume. A settle that arrives
   * while the resume still holds the steering window is kept for the resume
   * to confirm once it ends.
   */
  noteSettled(): void {
    const resume = this.#resumeAwaitingRun;
    if (resume === undefined) {
      return;
    }
    if (this.isSteering()) {
      if (!resume.runStarted) {
        resume.settled = true;
      }
      return;
    }
    this.#resumeAwaitingRun = undefined;
    this.#advanceAfterLocalDelivery(resume.generation);
  }

  /**
   * Continues the agent through omp's resume. omp aborts a running turn first,
   * and that turn's agent_end must not flush queued follow-ups into the
   * continuation, so the steering window stays open until omp admits it.
   * omp may admit the continuation and then skip its run, so the session
   * settling before any run starts delivers the queue instead.
   *
   * @returns resolves once omp has started the continuation
   */
  async resumeAgent(): Promise<void> {
    const generation = this.#generation;
    const handoff = {};
    const awaitingRun: ResumeHandoff = {
      generation,
      runStarted: false,
      runEnded: false,
      settled: false,
    };
    this.#steering.add(handoff);
    try {
      // Armed before sending: the continuation's agent_start can precede the acknowledgement.
      this.#resumeAwaitingRun = awaitingRun;
      await this.resume();
    } catch (error) {
      // A failed resume starts no turn, so no later agent_end delivers the queue.
      // A newer resume keeps its own marker, so its settling can still deliver.
      if (this.#resumeAwaitingRun === awaitingRun) {
        this.#resumeAwaitingRun = undefined;
      }
      this.#steering.delete(handoff);
      this.#advanceAfterLocalDelivery(generation);
      throw error;
    } finally {
      this.#steering.delete(handoff);
    }

    // Replay what the window held back; a newer resume owns the queue instead.
    if (this.#resumeAwaitingRun !== awaitingRun) {
      return;
    }
    if (awaitingRun.runEnded) {
      // The continued run already yielded, as its agent_end would have flushed.
      this.#resumeAwaitingRun = undefined;
      this.#advanceAfterLocalDelivery(generation);
    } else if (awaitingRun.runStarted) {
      // The continued run is live; its agent_end delivers the queue.
      this.#resumeAwaitingRun = undefined;
    } else if (awaitingRun.settled) {
      // A settle seen with the acknowledgement may predate admission, so ask omp before delivering.
      await this.#confirmSettled(awaitingRun);
    }
  }

  /**
   * Delivers the queue for a resume whose settle arrived inside its steering
   * window, once omp confirms the session is still settled and no run started.
   * An unsettled answer leaves the delivery to the next session_settled.
   *
   * @param awaitingRun the resume's run marker
   * @returns resolves once the check is done
   */
  async #confirmSettled(awaitingRun: ResumeHandoff): Promise<void> {
    awaitingRun.settled = false;
    const settled = await this.isSettled();
    if (settled && this.#resumeAwaitingRun === awaitingRun && !this.isSteering()) {
      this.#resumeAwaitingRun = undefined;
      this.#advanceAfterLocalDelivery(awaitingRun.generation);
    }
  }

  /**
   * Handles the prompt acknowledgement for one correlated queue delivery.
   *
   * @param id the prompt command id
   * @param generation the session generation that sent the prompt
   * @param result the prompt acknowledgement
   */
  #settleDeliveryAcknowledgement(
    id: string,
    generation: number,
    result: ResponseDataFor<"prompt">,
  ): void {
    const pending = this.#pendingPromptResults.get(id);
    if (pending === undefined || pending.generation !== generation) {
      return;
    }

    // A plain acknowledgement leaves the local outcome to its later prompt result.
    if (!pending.local && result?.agentInvoked === undefined) {
      return;
    }

    // Advance only through one path: an early local result or this acknowledgement.
    const local = pending.local || result?.agentInvoked === false;
    this.#pendingPromptResults.delete(id);
    if (local) {
      this.#advanceAfterLocalDelivery(generation);
    }
  }

  /**
   * Advances only when a correlated local command left no live turn.
   *
   * @param generation the session generation that completed locally
   */
  #advanceAfterLocalDelivery(generation: number): void {
    if (
      generation !== this.#generation ||
      !this.isReady() ||
      this.isInactive() ||
      this.isStreaming() ||
      this.isSteering()
    ) {
      return;
    }

    this.flushNext();
  }

  /**
   * Pairs admitted prompts with authoritative user rows without comparing
   * transformed content.
   */
  #reconcileEchoes(): void {
    // omp admits RPC input in submission order; local commands have no user row.
    // Responses can follow their user events, so wait for admission before
    // consuming a row.
    for (const [id, echo] of this.#echoes) {
      if (!echo.admitted || this.#unmatchedUserRows === 0) {
        break;
      }
      this.#echoes.delete(id);
      this.#unmatchedUserRows--;
      if (echo.echoId) {
        this.outbound({ kind: "promptSettled", echoId: echo.echoId });
      }
    }

    // Messages delivered outside a host submission must not cover a future prompt.
    if (this.#echoes.size === 0) {
      this.#unmatchedUserRows = 0;
    }
  }

  /**
   * Broadcasts the queued-follow-up list (strip) to the webview.
   */
  #emitQueue(): void {
    this.emit({
      kind: "pendingQueue",
      value: this.#queue.map(({ id, text }) => ({ id, text })),
    });
  }
}
