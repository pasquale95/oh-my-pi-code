// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { afterEach, expect, test } from "bun:test";
import { readySnapshot, settledSession } from "../../../../test/fixtures/host-state";
import { HostStore } from "../../state/store";
import { runExtensionCommand, withExtensionCommands } from "./extension-commands";

test("adds only the extension commands omp does not list, never twice", () => {
  // omp already lists /handoff and, in this case, its own /resume.
  const names = withExtensionCommands([
    { name: "handoff", source: "builtin" },
    { name: "resume", source: "builtin", description: "omp's own" },
  ]).map(({ name, description }) => `${name}:${description ?? ""}`);

  expect(names).toEqual([
    "handoff:",
    "resume:omp's own",
    "delete:Delete the current session and start a new one",
    "fork:Copy this session into a new one",
    "branch:Rewind to an earlier message of this branch",
    "tree:Move between the branches of this session",
    "new:Start a new session",
    "clear:Clear the conversation and keep the session",
    "restart:Restart omp and reopen this session",
    "pause:Pause all agents, or resume them",
    "hotkeys:Show the extension's keyboard shortcuts",
    "btw:Ask a side question without interrupting the agent",
  ]);
});

test("a command that takes no arguments leaves a draft with text after it to omp", () => {
  // Record what each draft does instead.
  const intents: unknown[] = [];
  const store = new HostStore((intent) => intents.push(intent));

  expect(runExtensionCommand(store, "/delete this file", [])).toBe(false);
  expect(runExtensionCommand(store, "/deleted", [])).toBe(false);
  expect(runExtensionCommand(store, "/delete", [])).toBe(true);
  expect(intents).toEqual([{ kind: "runHostCommand", command: "deleteSession" }]);
});

test("/fork runs the forkSession host command and /fork text goes to omp", () => {
  const intents: unknown[] = [];
  const store = new HostStore((intent) => intents.push(intent));

  expect(runExtensionCommand(store, "/fork something", [])).toBe(false);
  expect(runExtensionCommand(store, "/fork", [])).toBe(true);
  expect(intents).toEqual([{ kind: "runHostCommand", command: "forkSession" }]);
});

test("/clear runs the clearContext host command and keeps the draft's attachments", () => {
  const intents: unknown[] = [];
  const store = new HostStore((intent) => intents.push(intent));

  expect(runExtensionCommand(store, "/clear", [])).toBe("keepAttachments");
  expect(intents).toEqual([{ kind: "runHostCommand", command: "clearContext" }]);
});

test("/pause asks for the opposite of what omp reports and keeps the draft's attachments", () => {
  const intents: unknown[] = [];
  const store = new HostStore((intent) => intents.push(intent));

  for (const paused of [false, true]) {
    const sessionState = settledSession({ paused });
    store.handleMessage({ kind: "snapshot", state: readySnapshot({ sessionState }) });
    expect(runExtensionCommand(store, "/pause", [])).toBe("keepAttachments");
  }
  expect(intents).toEqual([
    { kind: "setPaused", paused: true },
    { kind: "setPaused", paused: false },
  ]);
});

test("a user's own command with the same name leaves the command to omp", () => {
  const store = new HostStore(() => {});

  expect(runExtensionCommand(store, "/tree", [{ name: "tree", source: "file" }])).toBe(false);
  expect(runExtensionCommand(store, "/resume", [{ name: "resume", source: "extension" }])).toBe(
    false,
  );
});

test("builtin entries keep the extension commands running locally", () => {
  const store = new HostStore(() => {});
  const available = withExtensionCommands([{ name: "switch", source: "builtin" }]);

  expect(runExtensionCommand(store, "/tree", available)).toBe("tree");
  expect(runExtensionCommand(store, "/switch", available)).toBe("modelPicker");
});

test("/btw asks a new side question, and /btw alone lists the topics", async () => {
  // Record the request each draft starts.
  const intents: unknown[] = [];
  const store = new HostStore((intent) => intents.push(intent));

  // The question starts a new topic; nothing else lists the topics.
  const started = runExtensionCommand(store, "/btw why is it slow?", []);
  expect(runExtensionCommand(store, "/btw", [])).toBe("sideQuestions");
  expect(intents).toEqual([
    {
      kind: "btw",
      requestId: expect.any(String),
      question: "why is it slow?",
      sessionId: "",
      revision: 0,
    },
  ]);

  // It resolves once omp accepted the question.
  const { requestId } = intents[0] as { requestId: string };
  store.handleMessage({ kind: "btwStarted", requestId });
  expect(await started).toBeUndefined();
});

afterEach(() => {
  l10n.config({ contents: {} });
});

test("descriptions are read in the display language when the palette is built", () => {
  // The bundle arrives after this module was imported, so the text must not be module scope.
  l10n.config({ contents: { "Copy this session into a new one": "Copia questa sessione" } });

  const fork = withExtensionCommands([]).find(({ name }) => name === "fork");

  expect(fork?.description).toBe("Copia questa sessione");
});
