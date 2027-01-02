// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeLogger } from "../../test/fakes/logger";
import type { HostDelta, SubagentSnapshot } from "../protocol/host-state";
import type { OmpEvent, RpcCommand, RpcSessionState } from "../protocol/omp";
import { SubagentStore } from "./subagent-store";
import { SubagentViewer, subagentTranscriptPath } from "./subagent-viewer";

type TodoStatus = RpcSessionState["todoPhases"][number]["tasks"][number]["status"];

let folder: string;
let mainFile: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "omp-subagent-viewer-"));
  mainFile = join(folder, "session.jsonl");
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

/**
 * Writes a transcript file, one JSON entry per line.
 *
 * @param path the file to write
 * @param entries the entries to serialise
 * @returns resolves once the file is written
 */
async function writeTranscript(path: string, entries: readonly object[]): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, entries.map((entry) => JSON.stringify(entry)).join("\n"));
}

/**
 * Builds a viewer over a fake CLI that records commands and can deliver events
 * while the subscription command is in flight.
 *
 * @param workers the registry the viewer reads statuses from
 * @param options how the fake CLI answers
 * @param options.duringSubscribe frames delivered while the subscription is being set
 * @param options.refuseSteer the error a steering command fails with
 * @param options.refuseSubscribe how many subscription changes the CLI refuses before accepting
 * @param options.disposed whether the owning controller was disposed
 * @returns the viewer, what it sent, published and warned about, both in one ordered log, a way to hold subscription changes, and waits for the next plan and view deltas
 */
function harness(
  workers: readonly SubagentSnapshot[],
  options: {
    duringSubscribe?: OmpEvent[];
    refuseSteer?: string;
    refuseSubscribe?: number;
    disposed?: boolean;
  } = {},
) {
  const commands: RpcCommand[] = [];
  const deltas: HostDelta[] = [];
  // Commands and deltas in the order they happened.
  const log: (RpcCommand | HostDelta)[] = [];
  const warnings: string[] = [];
  // Resolves the wait for the next whole-view delta, when a test is waiting for one.
  let viewPublished: (() => void) | undefined;
  let refusals = options.refuseSubscribe ?? 0;
  // While set, subscription changes wait for it, which keeps a load in flight.
  let gate: Promise<void> | undefined;
  const subagents = new SubagentStore(() => {});
  subagents.replace(workers);
  const client = {
    send: async (command: RpcCommand) => {
      commands.push(command);
      log.push(command);
      if (command.type === "set_subagent_subscription" && gate) {
        await gate;
      }
      if (command.type === "set_subagent_subscription" && refusals > 0) {
        refusals--;
        throw new Error("subscription refused");
      }
      if (command.type === "set_subagent_subscription" && command.level === "events") {
        for (const event of options.duringSubscribe ?? []) {
          viewer.handle(event);
        }
      }
      if (command.type === "steer_subagent" && options.refuseSteer) {
        throw new Error(options.refuseSteer);
      }
      return undefined;
    },
  };
  const notifier = {
    info: () => {},
    warn: (message: string) => warnings.push(message),
    error: () => {},
  };
  const viewer = new SubagentViewer(
    client as never,
    subagents,
    () => mainFile,
    () => false,
    () => false,
    () => options.disposed ?? false,
    notifier,
    (delta) => {
      deltas.push(delta);
      log.push(delta);
      if (delta.kind === "subagentView") {
        viewPublished?.();
      }
    },
    fakeLogger(),
  );

  // Holds subscription changes until the returned function is called.
  const hold = () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    gate = promise;

    return () => {
      gate = undefined;
      resolve();
    };
  };

  // Resolves when the viewer next publishes the whole view, for reloads no caller awaits.
  const nextView = async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    viewPublished = resolve;

    return promise;
  };

  return { viewer, commands, deltas, log, warnings, subagents, hold, nextView };
}

/**
 * Wraps one agent event as the CLI forwards it for a subagent.
 *
 * @param id registry id of the subagent
 * @param event the subagent's own agent event
 * @returns the forwarded frame
 */
function forwarded(id: string, event: Record<string, unknown>): OmpEvent {
  return { type: "subagent_event", payload: { id, event } } as OmpEvent;
}

test("a restored subagent takes its model, thinking level and role from its own file", async () => {
  // The saved Task result was written before omp picked the model, so the worker has none.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [
    { type: "session", id: "header" },
    { type: "model_change", id: "m1", model: "openai-codex/gpt-6-luna" },
    { type: "thinking_level_change", id: "t1", thinkingLevel: "medium" },
    {
      type: "session_init",
      id: "s1",
      agent: "scout",
      modelRole: "smol",
      resolvedModel: "openai-codex/gpt-6-luna:medium",
    },
    assignment,
  ]);
  const { viewer, subagents } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "completed", thinkingLevel: "high" },
  ]);

  // Open it.
  await viewer.open("Explore", [], 0);

  // Missing figures come from the file; a figure the worker already had is kept.
  expect(subagents.snapshot()[0]).toMatchObject({
    model: "openai-codex/gpt-6-luna",
    modelRole: "smol",
    thinkingLevel: "high",
  });
});

const assignment = {
  type: "message",
  id: "e1",
  message: { role: "user", content: "Map the ports", attribution: "agent", timestamp: 10 },
};
const reply = {
  type: "message",
  id: "e2",
  message: { role: "assistant", content: [{ type: "text", text: "Done" }], timestamp: 20 },
};

test("finds a subagent's file next to its parent and refuses ids that leave that folder", () => {
  // A top-level and a nested subagent both live in the folder named after their parent's file.
  expect(subagentTranscriptPath("/s/main.jsonl", "Explore")).toBe("/s/main/Explore.jsonl");
  expect(subagentTranscriptPath("/s/main/Explore.jsonl", "Explore.Deep")).toBe(
    "/s/main/Explore/Explore.Deep.jsonl",
  );

  // Path separators, parent references and a parent that is not a transcript are refused.
  for (const id of ["../escape", "a/b", "a\\b", "..", ""]) {
    expect(subagentTranscriptPath("/s/main.jsonl", id)).toBeUndefined();
  }
  expect(subagentTranscriptPath("/s/main.txt", "Explore")).toBeUndefined();
});

test("opens a finished subagent from its file with sender labels and without following events", async () => {
  // A finished worker whose file holds the assignment, a message from a sibling and a reply.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [
    { type: "session", id: "header" },
    assignment,
    {
      type: "custom_message",
      id: "e3",
      customType: "irc:incoming",
      display: true,
      details: { id: "irc-1", from: "Review", message: "Check the tests" },
      timestamp: new Date(15).toISOString(),
    },
    reply,
  ]);
  const { viewer, commands, deltas } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "completed" },
  ]);

  // Open it.
  await viewer.open("Explore", [], 0);

  // The whole transcript is published with who wrote each user-side message.
  const view = viewer.snapshot()!;
  expect(view.path).toEqual(["Explore"]);
  expect(view.available).toBe(true);
  expect(view.entries.map((entry) => entry.id)).toEqual(["e1", "e3", "e2"]);
  expect(view.senders).toEqual({ e1: "Main agent", e3: "Review" });
  expect(deltas.at(-1)).toEqual({ kind: "subagentView", value: view });
  expect(commands).toEqual([]);
});

test("a subagent without a transcript file opens as unavailable", async () => {
  // No file exists for this worker.
  const { viewer } = harness([{ id: "Ghost", index: 0, agent: "scout", status: "completed" }]);

  // Open it.
  await viewer.open("Ghost", [], 0);

  // The view opens empty and says there is no transcript.
  expect(viewer.snapshot()).toMatchObject({ path: ["Ghost"], available: false, entries: [] });
});

test("joins a running subagent: events from the load apply after the file and a saved message shows once", async () => {
  // The reply is already on disk, and its message_end also arrives while the file is read.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment, reply]);
  const { viewer, commands } = harness(
    [{ id: "Explore", index: 0, agent: "scout", status: "running" }],
    {
      duringSubscribe: [
        forwarded("Explore", { type: "message_end", message: reply.message }),
        forwarded("Explore", {
          type: "tool_execution_start",
          toolCallId: "call-1",
          toolName: "read",
          args: {},
        }),
        forwarded("Other", {
          type: "message_end",
          message: { role: "user", content: "x", timestamp: 1 },
        }),
      ],
    },
  );

  // Open it, then receive a new reply live.
  await viewer.open("Explore", [], 0);
  viewer.handle(
    forwarded("Explore", {
      type: "message_end",
      message: { role: "assistant", content: [{ type: "text", text: "More" }], timestamp: 30 },
    }),
  );

  // Token events were requested, the saved reply appears once, held and live events applied.
  expect(commands).toContainEqual({ type: "set_subagent_subscription", level: "events" });
  const view = viewer.snapshot()!;
  expect(view.entries).toHaveLength(3);
  expect(view.activeTools.map((tool) => tool.toolCallId)).toEqual(["call-1"]);
});

test("a returned background call keeps showing its job's output and its failure", async () => {
  // A running subagent whose command went to the background before its view opened.
  const frame = (state: string, text: string) => ({
    content: [{ type: "text", text }],
    details: { async: { state } },
  });
  const started = {
    type: "message",
    id: "r1",
    message: {
      role: "toolResult",
      toolCallId: "call-1",
      toolName: "bash",
      ...frame("running", "Started"),
      isError: false,
      timestamp: 20,
    },
  };
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment, started]);
  const { viewer, deltas } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "running" },
  ]);
  await viewer.open("Explore", [], 0);
  deltas.length = 0;

  // Its job reports output, then fails.
  for (const partialResult of [frame("running", "tick"), frame("failed", "boom")]) {
    viewer.handle(
      forwarded("Explore", {
        type: "tool_execution_update",
        toolCallId: "call-1",
        toolName: "bash",
        args: {},
        partialResult,
      }),
    );
  }

  // Both frames replace the call's result in place, and the call never becomes active again.
  expect(deltas).toMatchObject([
    {
      kind: "subagentEntryReplaced",
      entry: { id: "r1", message: { content: [{ text: "tick" }] } },
    },
    { kind: "subagentEntryReplaced", entry: { id: "r1", message: { isError: true } } },
  ]);
  expect(viewer.snapshot()).toMatchObject({ activeTools: [], entries: [{}, { id: "r1" }] });
});

test("a parent's running job survives a visit to its finished child", async () => {
  // Arrange: a running parent with a command in the background, and a child that has finished.
  const frame = (text: string) => ({
    content: [{ type: "text", text }],
    details: { async: { state: "running" } },
  });
  const launch = {
    type: "message",
    id: "r1",
    message: {
      role: "toolResult",
      toolCallId: "call-1",
      toolName: "bash",
      ...frame("launch"),
      isError: false,
      timestamp: 20,
    },
  };
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment, launch]);
  await writeTranscript(join(folder, "session", "Explore", "Explore.Deep.jsonl"), [
    { ...assignment, id: "n1" },
  ]);
  const { viewer } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "running" },
    { id: "Explore.Deep", index: 0, agent: "scout", status: "completed" },
  ]);
  await viewer.open("Explore", [], 0);
  viewer.handle(
    forwarded("Explore", {
      type: "tool_execution_update",
      toolCallId: "call-1",
      toolName: "bash",
      args: {},
      partialResult: frame("line 500"),
    }),
  );

  // Act: the child opens, and the reader goes back.
  await viewer.open("Explore.Deep", ["Explore"], 0);
  await viewer.close(false, ["Explore", "Explore.Deep"], 0);

  // Assert: the job still runs, with its latest output.
  expect(viewer.snapshot()?.entries.at(-1)).toMatchObject({
    message: { content: [{ text: "line 500" }], details: { async: { state: "running" } } },
  });
});

test("output from before a call returned never replaces its launch result", async () => {
  // Arrange: a running subagent calls a command that reports a job before it returns.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment]);
  const { viewer, deltas } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "running" },
  ]);
  await viewer.open("Explore", [], 0);
  const call = { toolCallId: "call-1", toolName: "bash" };
  const frame = (state: string, text: string) => ({
    content: [{ type: "text", text }],
    details: { async: { state } },
  });
  const update = (partialResult: object) =>
    viewer.handle(
      forwarded("Explore", { type: "tool_execution_update", ...call, args: {}, partialResult }),
    );
  viewer.handle(forwarded("Explore", { type: "tool_execution_start", ...call, args: {} }));
  update(frame("running", "early"));

  // Act: the call returns with its launch result.
  const launch = frame("running", "launch");
  viewer.handle(forwarded("Explore", { type: "tool_execution_end", ...call, result: launch }));
  viewer.handle(
    forwarded("Explore", {
      type: "message_end",
      message: { role: "toolResult", ...call, ...launch, isError: false, timestamp: 20 },
    }),
  );

  // Assert: the row shows what the call returned.
  expect(viewer.snapshot()?.entries.at(-1)).toMatchObject({
    message: { content: [{ text: "launch" }] },
  });

  // A running frame that arrives after the job's end changes nothing, so nothing is published.
  update(frame("completed", "done"));
  deltas.length = 0;
  update(frame("running", "late"));
  expect(deltas).toEqual([]);
});

test("messages waiting for a running subagent show until it takes them, and its end drops them", async () => {
  // The queue omp reported while the file was read rides on the view the load publishes.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment]);
  const { viewer, deltas, subagents, hold, nextView } = harness(
    [{ id: "Explore", index: 0, agent: "scout", status: "running" }],
    {
      duringSubscribe: [
        forwarded("Explore", { type: "queue_update", steering: ["first"], followUp: [] }),
        forwarded("Other", { type: "queue_update", steering: ["not ours"], followUp: [] }),
      ],
    },
  );
  await viewer.open("Explore", [], 0);
  expect(viewer.snapshot()?.queue).toEqual(["first"]);

  // A live change publishes the whole queue at once.
  viewer.handle(
    forwarded("Explore", { type: "queue_update", steering: ["first", "second"], followUp: [] }),
  );
  expect(deltas.at(-1)).toEqual({ kind: "subagentQueue", value: ["first", "second"] });

  // A subagent that ends drops its waiting row at once, before its final transcript is read.
  subagents.replace([{ id: "Explore", index: 0, agent: "scout", status: "completed" }]);
  const release = hold();
  const reloaded = nextView();
  viewer.handle({
    type: "subagent_lifecycle",
    payload: { id: "Explore", status: "completed" },
  } as OmpEvent);
  expect(deltas.at(-1)).toEqual({ kind: "subagentQueue", value: [] });
  expect(viewer.snapshot()?.queue).toBeUndefined();

  // The reloaded view brings no waiting message back.
  release();
  await reloaded;
  expect(viewer.snapshot()?.queue).toBeUndefined();
});

test("nested subagents resolve inside their parent's folder and closing returns one level", async () => {
  // A nested worker's file sits in the folder of its parent subagent's file.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment]);
  await writeTranscript(join(folder, "session", "Explore", "Explore.Deep.jsonl"), [
    { ...assignment, id: "n1" },
  ]);
  const { viewer } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "completed" },
    { id: "Explore.Deep", index: 0, agent: "scout", status: "completed" },
  ]);

  // Open the parent, then the nested worker.
  await viewer.open("Explore", [], 0);
  await viewer.open("Explore.Deep", ["Explore"], 0);

  // The nested assignment names the parent subagent, and back returns to that parent.
  expect(viewer.snapshot()).toMatchObject({
    path: ["Explore", "Explore.Deep"],
    senders: { n1: "Explore" },
  });
  await viewer.close(false, ["Explore", "Explore.Deep"], 0);
  expect(viewer.snapshot()).toMatchObject({ path: ["Explore"], senders: { e1: "Main agent" } });
});

test("leaving the view stops following events", async () => {
  // A running worker is being followed.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment]);
  const { viewer, commands, deltas } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "running" },
  ]);
  await viewer.open("Explore", [], 0);

  // Leave it, for example because the session changed.
  await viewer.reset();

  // The view closes and the CLI goes back to progress-only frames.
  expect(viewer.snapshot()).toBeUndefined();
  expect(deltas.at(-1)).toEqual({ kind: "subagentView", value: undefined });
  expect(commands.at(-1)).toEqual({ type: "set_subagent_subscription", level: "progress" });
});

test("a refused steering message is shown in a warning and touches no draft or transcript", async () => {
  // The CLI refuses because the worker already finished.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment]);
  const { viewer, deltas, warnings } = harness(
    [{ id: "Explore", index: 0, agent: "scout", status: "running" }],
    { refuseSteer: "Subagent not running: Explore" },
  );
  await viewer.open("Explore", [], 0);
  const published = deltas.length;

  // Send a message from the subagent's view.
  await viewer.steer("/compact", ["Explore"]);

  // The warning names the agent, the reason and the text; nothing else changes.
  expect(warnings).toEqual([
    "Message not delivered to Explore: Subagent not running: Explore. Your message: /compact",
  ]);
  expect(deltas.length).toBe(published);
});

test("a refused steering message from a disposed controller shows no warning", async () => {
  // The conversation was closed, so the CLI refuses the message.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment]);
  const { viewer, warnings } = harness(
    [{ id: "Explore", index: 0, agent: "scout", status: "running" }],
    { refuseSteer: "Subagent not running: Explore", disposed: true },
  );
  await viewer.open("Explore", [], 0);

  // A refused message from a closed conversation reaches no one.
  await viewer.steer("/compact", ["Explore"]);
  expect(warnings).toEqual([]);
});

test("actions from a conversation the host has left never reach another agent", async () => {
  // A is on screen and the user opens its nested worker A.B.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment]);
  await writeTranscript(join(folder, "session", "Explore", "Explore.Deep.jsonl"), [assignment]);
  const { viewer, commands, warnings } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "running" },
    { id: "Explore.Deep", index: 0, agent: "scout", status: "running" },
  ]);
  await viewer.open("Explore", [], 0);
  const opening = viewer.open("Explore.Deep", ["Explore"], 0);

  // Before A.B is shown, the user still sees A and stops or steers it.
  await viewer.cancel(["Explore"]);
  await viewer.steer("wait", ["Explore"]);
  await opening;

  // Neither command was sent to A.B; both were refused with a warning.
  expect(
    commands.filter(
      (command) => command.type === "cancel_subagent" || command.type === "steer_subagent",
    ),
  ).toEqual([]);
  expect(warnings).toEqual([
    "Stop not sent: the open conversation changed.",
    "Message not delivered: the open conversation changed. Your message: wait",
  ]);

  // Once A.B is on screen, its own actions go through.
  await viewer.cancel(["Explore", "Explore.Deep"]);
  expect(commands.at(-1)).toEqual({ type: "cancel_subagent", subagentId: "Explore.Deep" });
});

test("a refused subscription is asked for again by the next running view", async () => {
  // The CLI refuses the first request for live events.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment]);
  const { viewer, commands } = harness(
    [{ id: "Explore", index: 0, agent: "scout", status: "running" }],
    { refuseSubscribe: 1 },
  );
  const subscriptions = () =>
    commands.filter((command) => command.type === "set_subagent_subscription");

  // The first view still opens, from its file.
  await viewer.open("Explore", [], 0);
  expect(viewer.snapshot()?.path).toEqual(["Explore"]);

  // Reopening asks again, because the refusal never turned events on.
  await viewer.reset();
  await viewer.open("Explore", [], 0);
  expect(subscriptions()).toEqual([
    { type: "set_subagent_subscription", level: "events" },
    { type: "set_subagent_subscription", level: "events" },
  ]);
});

test("overlapping open and close end at the level the latest view needs", async () => {
  // A running worker is opened and closed again before omp is asked for its events.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment]);
  const { viewer, commands } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "running" },
  ]);
  const opening = viewer.open("Explore", [], 0);
  await viewer.reset();
  await opening;

  // The open was overtaken by the close, so omp is never switched to token-level events.
  expect(commands.filter((command) => command.type === "set_subagent_subscription")).toEqual([]);
});

test("a double click on a row opens it once and never shows the new path with old entries", async () => {
  // A running worker whose load is still in flight when the second click arrives.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment]);
  const { viewer, deltas, hold } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "running" },
  ]);
  const release = hold();

  // Both clicks were made while the webview showed the main chat.
  const opening = viewer.open("Explore", [], 0);
  await viewer.open("Explore", [], 0);
  expect(deltas).toEqual([]);
  release();
  await opening;

  // Only one level opened, and the one view published matches its own file.
  expect(deltas).toEqual([{ kind: "subagentView", value: viewer.snapshot() }]);
  expect(viewer.snapshot()).toMatchObject({ path: ["Explore"], entries: [{ id: "e1" }] });
});

test("a second row clicked while the first loads does not nest under it", async () => {
  // Two running workers of the main chat.
  const { viewer, hold } = harness([
    { id: "A", index: 0, agent: "scout", status: "running" },
    { id: "B", index: 1, agent: "scout", status: "running" },
  ]);
  const release = hold();

  // B is clicked from the main chat before A is on screen.
  const opening = viewer.open("A", [], 0);
  await viewer.open("B", [], 0);
  release();
  await opening;

  // A stays on screen, and B was not opened as its child.
  expect(viewer.snapshot()?.path).toEqual(["A"]);
});

test("a double click on back goes up one level, not two", async () => {
  // A running worker with a finished nested worker on screen.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment]);
  const { viewer, hold } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "running" },
    { id: "Explore.Deep", index: 0, agent: "scout", status: "completed" },
  ]);
  await viewer.open("Explore", [], 0);
  await viewer.open("Explore.Deep", ["Explore"], 0);
  const release = hold();

  // Both backs were pressed while the nested view was shown.
  const closing = viewer.close(false, ["Explore", "Explore.Deep"], 0);
  await viewer.close(false, ["Explore", "Explore.Deep"], 0);
  release();
  await closing;

  // The parent is on screen, not the main chat.
  expect(viewer.snapshot()?.path).toEqual(["Explore"]);
});

test("a refused open with no load running shows the view on screen again", async () => {
  // The main chat is on screen and nothing loads.
  const { viewer, deltas } = harness([]);

  // A click that names a view the host is not showing.
  await viewer.open("Explore", ["Gone"], 0);

  // The webview is told the main chat is still on screen, so it stops waiting.
  expect(deltas).toEqual([{ kind: "subagentView", value: undefined }]);
});

test("back while a nested view loads leaves the view on screen and cancels the load", async () => {
  // A and its nested worker A.B are on screen, and A.B.C is still loading.
  await writeTranscript(join(folder, "session", "A.jsonl"), [assignment]);
  const { viewer, hold } = harness([
    { id: "A", index: 0, agent: "scout", status: "running" },
    { id: "A.B", index: 0, agent: "scout", status: "running" },
    { id: "A.B.C", index: 0, agent: "scout", status: "running" },
  ]);
  await viewer.open("A", [], 0);
  await viewer.open("A.B", ["A"], 0);
  const release = hold();
  const opening = viewer.open("A.B.C", ["A", "A.B"], 0);

  // Back was pressed on A.B, so it returns to A and A.B.C never shows.
  const closing = viewer.close(false, ["A", "A.B"], 0);
  release();
  await Promise.all([opening, closing]);
  expect(viewer.snapshot()).toMatchObject({ path: ["A"], entries: [{ id: "e1" }] });

  // Back from A while A.B loads again returns to the main chat.
  const reopening = viewer.open("A.B", ["A"], 0);
  await viewer.close(false, ["A"], 0);
  await reopening;
  expect(viewer.snapshot()).toBeUndefined();
});

test("a back from a view that is no longer on screen does not close the newer one", async () => {
  // A's nested worker A.B has replaced A on screen.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment]);
  const { viewer } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "completed" },
    { id: "Explore.Deep", index: 0, agent: "scout", status: "completed" },
  ]);
  await viewer.open("Explore", [], 0);
  await viewer.open("Explore.Deep", ["Explore"], 0);

  // The click was made while the webview still showed A.
  await viewer.close(true, ["Explore"], 0);
  expect(viewer.snapshot()?.path).toEqual(["Explore", "Explore.Deep"]);
});

test("Go to main chat while a nested view loads returns to the main chat", async () => {
  // A is on screen and its nested worker A.B is still loading.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment]);
  const { viewer, hold } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "completed" },
    { id: "Explore.Deep", index: 0, agent: "scout", status: "running" },
  ]);
  await viewer.open("Explore", [], 0);
  const release = hold();
  const opening = viewer.open("Explore.Deep", ["Explore"], 0);

  // The button was pressed while the webview still showed A.
  await viewer.close(true, ["Explore"], 0);
  release();
  await opening;
  expect(viewer.snapshot()).toBeUndefined();
});

test("a reload while a nested view loads shows the parent with its own transcript and queue", async () => {
  // A is on screen with a waiting message, and its nested worker A.B is still loading.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment]);
  await writeTranscript(join(folder, "session", "Explore", "Explore.Deep.jsonl"), [
    { ...assignment, id: "n1" },
  ]);
  const { viewer, hold } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "completed" },
    { id: "Explore.Deep", index: 0, agent: "scout", status: "running" },
  ]);
  await viewer.open("Explore", [], 0);
  viewer.handle(forwarded("Explore", { type: "queue_update", steering: ["parent"], followUp: [] }));
  const release = hold();
  const opening = viewer.open("Explore.Deep", ["Explore"], 0);
  viewer.handle(
    forwarded("Explore.Deep", { type: "queue_update", steering: ["child"], followUp: [] }),
  );

  // A reloaded webview gets A's path with A's entries and queue, never A.B's over A's.
  expect(viewer.snapshot()).toMatchObject({
    path: ["Explore"],
    entries: [{ id: "e1" }],
    queue: ["parent"],
  });

  // The parent on screen still follows its own queue: it took its message meanwhile.
  viewer.handle(forwarded("Explore", { type: "queue_update", steering: [], followUp: [] }));
  expect(viewer.snapshot()?.queue).toBeUndefined();
  release();
  await opening;
  expect(viewer.snapshot()).toMatchObject({
    path: ["Explore", "Explore.Deep"],
    entries: [{ id: "n1" }],
    queue: ["child"],
  });
});

test("a running parent keeps its live events until a finished child is on screen", async () => {
  // The running parent A is on screen with a waiting message; its child A.B has finished.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment]);
  await writeTranscript(join(folder, "session", "Explore", "Explore.Deep.jsonl"), [
    { ...assignment, id: "n1" },
  ]);
  const { viewer, log } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "running" },
    { id: "Explore.Deep", index: 0, agent: "scout", status: "completed" },
  ]);
  await viewer.open("Explore", [], 0);
  viewer.handle(forwarded("Explore", { type: "queue_update", steering: ["parent"], followUp: [] }));
  log.length = 0;

  // While A.B's file is read, A still follows its own queue and takes its message.
  const opening = viewer.open("Explore.Deep", ["Explore"], 0);
  viewer.handle(forwarded("Explore", { type: "queue_update", steering: [], followUp: [] }));
  expect(viewer.snapshot()).toMatchObject({ path: ["Explore"] });
  expect(viewer.snapshot()?.queue).toBeUndefined();

  // Live events are turned off only after A.B is on screen.
  await opening;
  expect(log.map((item) => ("kind" in item ? item.kind : item.type))).toEqual([
    "subagentQueue",
    "subagentView",
    "set_subagent_subscription",
  ]);
  expect(log.at(-1)).toEqual({ type: "set_subagent_subscription", level: "progress" });
});

/**
 * Builds a one-phase plan with the given task statuses.
 *
 * @param statuses the status of each task, in order
 * @returns the plan as omp stores it
 */
function plan(...statuses: TodoStatus[]): RpcSessionState["todoPhases"] {
  return [
    {
      name: "Work",
      tasks: statuses.map((status, index) => ({ content: `task ${index + 1}`, status })),
    },
  ];
}

/**
 * Builds a saved Todo result entry for a subagent's file.
 *
 * @param id the entry id
 * @param phases the plan the Todo call returned
 * @returns the file entry
 */
function todoResultEntry(id: string, phases: ReturnType<typeof plan>) {
  return {
    type: "message",
    id,
    message: {
      role: "toolResult",
      toolCallId: `call-${id}`,
      toolName: "todo",
      content: [],
      details: { phases },
      isError: false,
      timestamp: 30,
    },
  };
}

/**
 * Builds the entry omp saves when a plan changes inside an eval cell.
 *
 * @param id the entry id
 * @param phases the plan the eval committed
 * @returns the file entry
 */
function planEditEntry(id: string, phases: ReturnType<typeof plan>) {
  return { type: "custom", id, customType: "user_todo_edit", data: { phases } };
}

/**
 * Wraps a saved tool result of a subagent as the CLI forwards it in `message_end`.
 *
 * @param toolCallId the tool call the result answers
 * @param toolName the tool that ran
 * @param details the tool result details
 * @returns the forwarded frame
 */
function savedResult(toolCallId: string, toolName: string, details: unknown): OmpEvent {
  return forwarded("Explore", {
    type: "message_end",
    message: {
      role: "toolResult",
      toolCallId,
      toolName,
      content: [],
      details,
      isError: false,
      timestamp: 40,
    },
  });
}

test("an opened subagent shows its latest plan, including one changed from an eval cell", async () => {
  // The file holds a direct Todo result, then a later plan edit saved by an eval.
  const file = join(folder, "session", "Explore.jsonl");
  await writeTranscript(file, [
    assignment,
    todoResultEntry("t1", plan("pending", "pending", "pending")),
    planEditEntry("t2", plan("completed", "pending", "pending")),
  ]);
  const { viewer } = harness([{ id: "Explore", index: 0, agent: "scout", status: "completed" }]);

  // Open it.
  await viewer.open("Explore", [], 0);

  // The saved edit wins because it came last.
  expect(viewer.snapshot()?.todoPhases).toEqual(plan("completed", "pending", "pending"));
});

test("a live todo_updated frame publishes the plan without replacing the transcript", async () => {
  // A running worker made its plan through a direct Todo call.
  const file = join(folder, "session", "Explore.jsonl");
  await writeTranscript(file, [assignment, todoResultEntry("t1", plan("pending", "pending"))]);
  const { viewer, deltas } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "running" },
  ]);
  await viewer.open("Explore", [], 0);
  const viewDeltas = deltas.filter((delta) => delta.kind === "subagentView").length;

  // An eval cell changes the plan; another subagent's frame is ignored.
  viewer.handle(
    forwarded("Explore", { type: "todo_updated", phases: plan("completed", "pending") }),
  );
  viewer.handle(forwarded("Other", { type: "todo_updated", phases: plan("abandoned") }));

  // Only the plan changes.
  expect(deltas.filter((delta) => delta.kind === "subagentTodoPhases")).toEqual([
    { kind: "subagentTodoPhases", value: plan("completed", "pending") },
  ]);
  expect(deltas.filter((delta) => delta.kind === "subagentView")).toHaveLength(viewDeltas);
  expect(viewer.snapshot()?.todoPhases).toEqual(plan("completed", "pending"));
});

test("a Todo result that arrives after the view opened updates the plan when its end event was missed", async () => {
  // The Todo call ended before the view opened, so its file still holds the older plan.
  const file = join(folder, "session", "Explore.jsonl");
  await writeTranscript(file, [assignment, todoResultEntry("t1", plan("pending"))]);
  const { viewer, deltas } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "running" },
  ]);
  viewer.handle(
    forwarded("Explore", {
      type: "tool_execution_end",
      toolCallId: "todo-2",
      toolName: "todo",
      result: { content: [], details: { phases: plan("completed") } },
      isError: false,
    }),
  );
  await viewer.open("Explore", [], 0);

  // The saved result reaches the open view.
  viewer.handle(savedResult("todo-2", "todo", { phases: plan("completed") }));

  // The dock's plan follows the card the result adds.
  expect(deltas.filter((delta) => delta.kind === "subagentTodoPhases")).toEqual([
    { kind: "subagentTodoPhases", value: plan("completed") },
  ]);
  expect(viewer.snapshot()?.todoPhases).toEqual(plan("completed"));
});

test.each([
  ["a todo_updated frame after a held Todo result", true, plan("completed", "completed")],
  ["a held Todo result after a todo_updated frame", false, plan("completed")],
])("while a view loads, %s keeps arrival order", async (_name, resultFirst, expected) => {
  // Both frames arrive before the file is applied.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [assignment]);
  const result = savedResult("todo-1", "todo", { phases: plan("completed") });
  const updated = forwarded("Explore", {
    type: "todo_updated",
    phases: plan("completed", "completed"),
  });
  const { viewer } = harness([{ id: "Explore", index: 0, agent: "scout", status: "running" }], {
    duringSubscribe: resultFirst ? [result, updated] : [updated, result],
  });
  await viewer.open("Explore", [], 0);

  // The later frame wins.
  expect(viewer.snapshot()?.todoPhases).toEqual(expected);
});

test("while a view loads, a held todo_updated frame older than the file's Todo result does not win", async () => {
  // The file already holds a newer Todo result than the plan frame that arrived during the load.
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [
    assignment,
    planEditEntry("e1", plan("completed")),
    todoResultEntry("t1", plan("completed", "completed")),
  ]);
  const stale = forwarded("Explore", { type: "todo_updated", phases: plan("completed") });
  const result = savedResult("call-t1", "todo", { phases: plan("completed", "completed") });
  const { viewer } = harness([{ id: "Explore", index: 0, agent: "scout", status: "running" }], {
    duringSubscribe: [stale, result],
  });

  // Open it while both frames are held.
  await viewer.open("Explore", [], 0);

  // The saved Todo result, replayed last, keeps its plan.
  expect(viewer.snapshot()?.todoPhases).toEqual(plan("completed", "completed"));
});

test("ranks nested Task calls within the open subagent conversation", async () => {
  // Builds one tool call in the child conversation.
  const call = (id: string) => ({ type: "toolCall", id, name: "task", arguments: { task: id } });
  // Builds one persisted message entry.
  const entry = (id: string, parentId: string | null, body: object) => ({
    type: "message",
    id,
    parentId,
    timestamp: new Date(0).toISOString(),
    message: body,
  });
  await writeTranscript(join(folder, "session", "Explore.jsonl"), [
    entry("calls", null, {
      role: "assistant",
      content: [call("nested-a"), call("nested-b")],
      timestamp: 1,
    }),
    entry("result-b", "calls", {
      role: "toolResult",
      toolName: "task",
      toolCallId: "nested-b",
      content: [],
      timestamp: 3,
      details: {
        results: [{ id: "Explore.Other", index: 1, agent: "scout", exitCode: 0 }],
      },
    }),
    entry("result-a", "result-b", {
      role: "toolResult",
      toolName: "task",
      toolCallId: "nested-a",
      content: [],
      timestamp: 1,
      details: { results: [{ id: "Explore.Deep", index: 0, agent: "scout", exitCode: 0 }] },
    }),
  ]);
  const { viewer, subagents } = harness([
    { id: "Explore", index: 0, agent: "scout", status: "completed", launchRank: 4 },
    { id: "Explore.Deep", index: 0, agent: "scout", status: "completed" },
    { id: "Explore.Other", index: 1, agent: "scout", status: "completed" },
  ]);

  await viewer.open("Explore", [], 0);

  // The child conversation starts at zero; the parent's rank is not inherited.
  expect(subagents.snapshot().find((worker) => worker.id === "Explore.Deep")).toMatchObject({
    parentToolCallId: "nested-a",
    launchRank: 0,
  });
  expect(subagents.snapshot().find((worker) => worker.id === "Explore.Other")).toMatchObject({
    parentToolCallId: "nested-b",
    launchRank: 1,
  });
  expect(subagents.snapshot().find((worker) => worker.id === "Explore")).toMatchObject({
    launchRank: 4,
  });
});
