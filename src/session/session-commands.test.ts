// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import type { HostDelta } from "../protocol/host-state";
import type { RpcAvailableSlashCommand, RpcSessionState } from "../protocol/omp";
import { SessionCommands } from "./session-commands";

/**
 * Builds a command owner over a scripted CLI connection.
 *
 * @param responses canned replies keyed by command type
 * @returns the owner and the deltas it published
 */
function buildCommands(responses: Record<string, unknown> = {}) {
  const deltas: HostDelta[] = [];
  const commands = new SessionCommands(
    {
      send: async (command: { type: string }) => responses[command.type] ?? {},
    } as never,
    () => false,
    (delta) => deltas.push(delta),
    async () => {},
  );

  return { commands, deltas };
}

test("switching to a model clears the previous model's unavailable toggles", () => {
  const { commands, deltas } = buildCommands();
  commands.apply({
    sessionId: "s",
    fastModeEnabled: false,
    model: { id: "old" },
  } as RpcSessionState);
  commands.applyModeOutput("Computer use is unavailable in this session.");
  deltas.length = 0;

  commands.apply({
    sessionId: "s",
    fastModeEnabled: false,
    model: { id: "new" },
  } as RpcSessionState);

  expect(commands.unavailableModeToggles).toEqual([]);
  expect(deltas).toContainEqual({ kind: "unavailableModeToggles", value: [] });
});

test("re-reading state for the same model keeps its unavailable toggles", () => {
  const { commands } = buildCommands();
  commands.apply({
    sessionId: "s",
    fastModeEnabled: false,
    model: { id: "only" },
  } as RpcSessionState);
  commands.applyModeOutput("Computer use is unavailable in this session.");

  commands.apply({
    sessionId: "s",
    fastModeEnabled: false,
    model: { id: "only" },
  } as RpcSessionState);

  expect(commands.unavailableModeToggles).toEqual(["computer"]);
});

test("unrelated command output leaves the mode indicators unchanged", () => {
  const { commands } = buildCommands();

  commands.applyModeOutput("Fast mode enabled.");
  expect(commands.applyModeOutput("Nothing to see here.")).toBe(false);
  expect(commands.activeModeToggles).toEqual(["fast"]);
});

test("a reply that changes a state-reported mode asks for a state read without toggling", () => {
  const { commands } = buildCommands();

  expect(commands.applyModeOutput("Plan mode on.")).toBe(true);
  expect(commands.applyModeOutput("Plan mode off.")).toBe(true);
  expect(commands.applyModeOutput("Advisor enabled.")).toBe(true);
  expect(commands.applyModeOutput("Extended context disabled.")).toBe(true);
  expect(commands.applyModeOutput("Computer use enabled")).toBe(true);
  expect(commands.activeModeToggles).toEqual([]);
});

test("the state sets the plan, advisor, extended-context and computer toggles", () => {
  const { commands } = buildCommands();
  const live = { name: "default", status: "running", model: { provider: "p", id: "m" } };

  commands.apply({
    sessionId: "s",
    planModeEnabled: true,
    advisorEnabled: true,
    advisors: [live],
    extendedContextEnabled: true,
    computerActive: true,
  } as RpcSessionState);
  expect(commands.activeModeToggles).toEqual(["plan", "advisor", "extendedContext", "computer"]);

  // An advisor with no live model is configured but cannot review, and a state without the fields is off.
  commands.apply({
    sessionId: "s",
    advisorEnabled: true,
    advisors: [{ name: "default", status: "no_model" }],
  } as RpcSessionState);
  expect(commands.activeModeToggles).toEqual([]);
});

test("advertising commands publishes the new catalog", () => {
  const { commands, deltas } = buildCommands();
  const catalog: RpcAvailableSlashCommand[] = [
    { name: "rename", source: "builtin", input: { hint: "[title]" } } as RpcAvailableSlashCommand,
  ];

  commands.setAvailableCommands(catalog);

  expect(commands.availableCommands).toEqual(catalog);
  expect(deltas).toEqual([{ kind: "availableCommands", value: catalog }]);
});

test("turning the loop on sends one /loop, and none while a loop is on", async () => {
  // omp answers each request only when the test says so.
  const sent: unknown[] = [];
  let answer = Promise.withResolvers<object>();
  const commands = new SessionCommands(
    {
      send: (command: object) => {
        sent.push(command);
        return answer.promise;
      },
    } as never,
    () => false,
    () => {},
    async () => {},
  );
  commands.apply({ sessionId: "s", loop: null } as RpcSessionState);

  // A double click sends one command; a second `/loop` would end the loop again.
  const first = commands.enableLoop();
  await commands.enableLoop();
  expect(sent).toEqual([{ type: "prompt", message: "/loop", streamingBehavior: "followUp" }]);

  // After a refusal the switch works again.
  answer.reject(new Error("refused"));
  await expect(first).rejects.toThrow("refused");
  answer = Promise.withResolvers<object>();
  answer.resolve({});
  await commands.enableLoop();
  expect(sent).toHaveLength(2);

  // A click made before the view heard of a running loop must not end it.
  commands.applyLoop({ state: "running" });
  expect(commands.activeModeToggles).toEqual(["loop"]);
  await commands.enableLoop();
  expect(sent).toHaveLength(2);

  // The mode ends with the omp process.
  commands.markInterrupted();
  expect(commands.activeModeToggles).toEqual([]);
});

test("a goal that starts during a state read keeps the session unsettled, more usage does not", async () => {
  // omp answers each read only when the test says so.
  let answer = Promise.withResolvers<object>();
  const commands = new SessionCommands(
    { send: () => answer.promise } as never,
    () => false,
    () => {},
    async () => {},
  );
  const goal = (tokensUsed: number): RpcSessionState["goal"] => ({
    enabled: true,
    mode: "active",
    goal: {
      id: "g",
      objective: "Fix it",
      status: "active",
      tokensUsed,
      timeUsedSeconds: 0,
      createdAt: 1,
      updatedAt: 1,
    },
  });
  const settled = { sessionId: "s", isSettled: true, goal: null } as RpcSessionState;
  commands.apply(settled);

  // The answer is older than the goal, whose turn is about to start.
  const older = commands.refresh();
  commands.applyGoal(goal(0));
  answer.resolve(settled);
  await older;
  expect(commands.sessionState).toMatchObject({ isSettled: false, goal: goal(0) });

  // A usage update starts no turn, so omp's answer that nothing runs stands.
  answer = Promise.withResolvers<object>();
  const newer = commands.refresh();
  commands.applyGoal(goal(10));
  answer.resolve(settled);
  await newer;
  expect(commands.sessionState).toMatchObject({ isSettled: true, goal: goal(10) });
});

test("an interrupted session keeps its identity but drops every source of work", () => {
  const { commands, deltas } = buildCommands();
  commands.apply({
    sessionId: "s",
    sessionFile: "/s.jsonl",
    isStreaming: true,
    loop: { state: "running" },
    paused: true,
  } as RpcSessionState);
  deltas.length = 0;

  commands.markInterrupted();

  expect(commands.sessionState).toMatchObject({
    sessionId: "s",
    sessionFile: "/s.jsonl",
    isStreaming: false,
    isSettled: true,
    loop: null,
    paused: false,
  });
});

test("a state for another session retires an in-flight automatic-title claim", () => {
  const { commands } = buildCommands();
  commands.apply({ sessionId: "A", fastModeEnabled: false } as RpcSessionState);
  expect(commands.tryClaimAutoTitle("A")).toBe(true);

  // A switch fetches fresh state for B; A's claim cannot survive it.
  commands.apply({ sessionId: "B", fastModeEnabled: false } as RpcSessionState);

  // Returning to A must allow a second attempt, since its first never landed.
  commands.apply({ sessionId: "A", fastModeEnabled: false } as RpcSessionState);
  expect(commands.tryClaimAutoTitle("A")).toBe(true);
});

test("a state that already carries a name retires the claim for the same session", () => {
  const { commands } = buildCommands();
  commands.apply({ sessionId: "A", fastModeEnabled: false } as RpcSessionState);
  expect(commands.tryClaimAutoTitle("A")).toBe(true);

  commands.apply({
    sessionId: "A",
    sessionName: "Named by the CLI",
    fastModeEnabled: false,
  } as RpcSessionState);

  // A named session stops asking, so the retired claim cannot be re-claimed here.
  expect(commands.tryClaimAutoTitle("A")).toBe(true);
});

test("an unrelated state refresh keeps the claim for the same unnamed session", () => {
  const { commands } = buildCommands();
  commands.apply({ sessionId: "A", fastModeEnabled: false } as RpcSessionState);
  expect(commands.tryClaimAutoTitle("A")).toBe(true);

  commands.apply({ sessionId: "A", fastModeEnabled: true } as RpcSessionState);

  expect(commands.tryClaimAutoTitle("A")).toBe(false);
});

test("interrupting a session retires the claim because its request can never settle", () => {
  const { commands } = buildCommands();
  commands.apply({ sessionId: "A", fastModeEnabled: false } as RpcSessionState);
  expect(commands.tryClaimAutoTitle("A")).toBe(true);

  commands.markInterrupted();

  expect(commands.tryClaimAutoTitle("A")).toBe(true);
});

test("a session spends at most three automatic-title attempts", () => {
  const { commands } = buildCommands();

  // Each interrupted request retires the claim, leaving the allowance to decide.
  for (let attempt = 1; attempt <= 3; attempt++) {
    expect(commands.tryClaimAutoTitle("A")).toBe(true);
    commands.markInterrupted();
  }

  expect(commands.tryClaimAutoTitle("A")).toBe(false);
  expect(commands.tryClaimAutoTitle("B")).toBe(true);
});
