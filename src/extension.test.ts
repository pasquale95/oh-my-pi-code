// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  MAX_RPC_FRAME_BYTES,
  MAX_RPC_REASSEMBLED_BYTES,
} from "@oh-my-pi/pi-coding-agent/modes/rpc/rpc-frame";
import * as l10n from "@vscode/l10n";
import { beforeAll, expect, mock, spyOn, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SavedChatRecord } from "./application/saved-chat";
import { SessionRuntime } from "./application/session-runtime";
import type { activate as Activate } from "./extension";
import { RECOMMENDED_CLI_VERSION } from "./ports/cli";
import { CliNotFoundError } from "./protocol/errors";
import type { ConversationIntent, HostMessage, WebviewIntent } from "./protocol/webview-messages";
import { ProcessCliLocatorAdapter } from "./rpc/cli-locator";
import { StdioAgentTransportAdapter } from "./rpc/stdio-transport";
import { HostStore } from "./ui/state/store";

let testEnvironment: object;
mock.module("./ide/vscode-env", () => ({
  VscodeEnv: class {
    constructor() {
      return testEnvironment;
    }
  },
}));

mock.module("vscode", () => ({
  l10n: { bundle: undefined },
  Disposable: {
    from: (...disposables: Array<{ dispose(): void }>) => ({
      dispose: () => disposables.forEach((disposable) => disposable.dispose()),
    }),
  },
}));

let activate: typeof Activate;

beforeAll(async () => {
  // The vscode runtime is only present in an extension host; install Bun's
  // test double before loading the module that imports it.
  ({ activate } = await import("./extension"));
});

/** Waits for messages from the real child process without assuming pipe scheduling. */
async function waitForState(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 3000;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("Timed out waiting for the extension state");
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

for (const [failure, midTurn] of [
  ["lookup", false],
  ["initial-lookup", false],
  ["rapid-switch", false],
  ["spawn", true],
  ["connect", true],
  ["restart-model", false],
  ["restart-model-connect", false],
  ["removed-during-restart", false],
  ["concurrent-restart", false],
  ["dispose-start", false],
  ["changed-folders", false],
  ["restore-error", false],
  ["resume", false],
  ["fresh-connect", false],
  ["resume-failure", false],
  ["partial-connect", false],
  ["no-session", false],
  ["missing-session", false],
  ["missing-session-connect", false],
  ["removed-during-restore", false],
  ["manual-webview-resume", false],
  ["manual-unrelated-error", false],
  ["manual-fallback-failure", false],
  ["manual-first-restore-error", false],
  ["current-session", true],
] as const) {
  const recovering = [
    "restore-error",
    "resume",
    "fresh-connect",
    "resume-failure",
    "partial-connect",
    "removed-during-restore",
    "manual-first-restore-error",
  ].includes(failure);
  const unavailable = ["no-session", "missing-session", "missing-session-connect"].includes(
    failure,
  );
  const manual = failure.startsWith("manual-");
  const manualFirst = failure === "manual-first-restore-error";
  test(
    failure === "changed-folders"
      ? "uses current additional workspace folders when restarting"
      : failure === "concurrent-restart"
        ? "coalesces concurrent restarts into one replacement connection"
        : failure === "dispose-start"
          ? "does not start a process after disposal during CLI lookup"
          : manual
            ? `manual session recovery handles ${failure}`
            : recovering || unavailable
              ? `startup recovery handles ${failure}`
              : `a healthy ${midTurn ? "mid-turn" : "idle"} restart remains recoverable after ${failure} failure`,
    async () => {
      // Run the real startup, child transport and controller behind a narrow editor facade.
      const dir = await mkdtemp(join(tmpdir(), "omp-restart-"));
      const sessionFile = join(dir, "session.jsonl");
      const cli = join(dir, "cli.ts");
      const freshSessionFile = join(dir, "fresh.jsonl");
      const argumentsFile = join(dir, "arguments.json");
      await writeFile(
        sessionFile,
        [
          {
            type: "session",
            version: 3,
            id: "restart",
            timestamp: "2026-01-01T00:00:00.000Z",
            cwd: dir,
          },
          {
            type: "message",
            message: { role: "user", content: "Retain this history", timestamp: 1 },
          },
        ]
          .map((entry) => JSON.stringify(entry))
          .join("\n"),
      );
      await writeFile(
        freshSessionFile,
        JSON.stringify({
          type: "session",
          version: 3,
          id: "fresh",
          timestamp: "2026-01-01T00:00:00.000Z",
          cwd: dir,
        }),
      );
      if (failure.startsWith("missing-session")) {
        await rm(sessionFile);
      }
      await writeFile(
        cli,
        `
      import { createInterface } from "node:readline";
      import { unlinkSync, writeFileSync } from "node:fs";
      if (${failure === "changed-folders"}) writeFileSync(${JSON.stringify(argumentsFile)}, JSON.stringify(process.argv));
      const send = (frame) => console.log(JSON.stringify(frame));
      const recovering = ${recovering};
      if (${failure === "removed-during-restore" || failure === "removed-during-restart"} && process.argv.includes("--resume")) {
        unlinkSync(${JSON.stringify(sessionFile)});
        console.error("Session file not found");
        process.exit(1);
      }
      if ((recovering && process.argv.includes("--resume")) || process.argv[2] === "missing-model") {
        console.error(${JSON.stringify(failure === "restore-error" || manualFirst ? "Session history is unreadable" : "error: Could not restore model removed/old-model")});
        process.exit(1);
      }
      let restored = ${!manual && !unavailable} && !recovering && !["fresh", "partial-connect"].includes(process.argv[2]);
      let heldSwitch;
      let releasedSwitch = false;
      createInterface({ input: process.stdin }).on("line", (line) => {
        // Release a held switch when the test has submitted both selections.
        const frame = JSON.parse(line);
        if (frame.type === "test_release") {
          releasedSwitch = true;
          if (heldSwitch) {
            send({ type: "response", id: heldSwitch.id, command: heldSwitch.type, success: true, data: {} });
          }
          return;
        }
        // Hold the first switch until the test permits the CLI to complete it.
        if (${failure === "rapid-switch"} && frame.type === "switch_session") {
          restored = frame.sessionPath === ${JSON.stringify(sessionFile)};
          if (!restored && !releasedSwitch) {
            heldSwitch = frame;
            return;
          }
          send({ type: "response", id: frame.id, command: frame.type, success: true, data: {} });
          return;
        }
        if (frame.type === "set_host_tools" && process.argv[2] === "partial-connect") {
          send({ type: "response", id: frame.id, command: frame.type, success: false, error: "Host tools unavailable" });
          return;
        }
        if (frame.type === "set_event_filter" && process.argv[2] === "bad-connect") {
          send({ type: "response", id: frame.id, command: frame.type, success: false, error: "Event filter unavailable" });
          return;
        }
        if (frame.type === "switch_session") {
          if (${failure === "manual-unrelated-error"} && !frame.provider) {
            send({ type: "response", id: frame.id, command: frame.type, success: false, error: "Session file not found" });
            return;
          }
          if (${failure === "resume-failure" || failure === "manual-fallback-failure"} || frame.provider !== "available" || frame.modelId !== "default-model") {
            send({ type: "response", id: frame.id, command: frame.type, success: false, error: frame.provider ? "Model not found: " + frame.provider + "/" + frame.modelId : "Could not restore model removed/old-model" });
            return;
          }
          restored = true;
        }
        const data = {
          negotiate_protocol: { protocolVersion: 2 },
          get_state: { sessionId: restored ? "restart" : "fresh", sessionFile: restored ? ${JSON.stringify(sessionFile)} : ${JSON.stringify(freshSessionFile)}, model: { provider: "available", id: "default-model" }, isStreaming: false, messageCount: restored ? 1 : 0 },
          get_entries: restored ? { entries: [{ type: "message", id: "saved", parentId: null, timestamp: new Date(0).toISOString(), message: { role: "user", content: "Retain this history", timestamp: 1 } }], leafId: "saved" } : { entries: [], leafId: null },
          get_subagents: { subagents: [] },
        };
        send({ type: "response", id: frame.id, command: frame.type, success: true, data: data[frame.type] ?? {} });
        if (frame.type === "get_subagents" && process.argv[2] === "streaming") {
          send({ type: "agent_start" });
          send({ type: "message_start", message: { role: "assistant", content: [{ type: "text", text: "Keep the partial reply" }], timestamp: 2 } });
          send({ type: "tool_execution_start", toolCallId: "tool", toolName: "bash", args: {} });
          send({ type: "extension_ui_request", id: "approval", method: "select", approval: true, title: "Allow tool: bash", options: ["Approve", "Deny"] });
          send({ type: "extension_ui_request", id: "ask", method: "form", html: '<form><label>Name <input name="n"></label></form>' });
          send({ type: "extension_ui_request", id: "input", method: "input", title: "Input" });
        }
      });
      send({ type: "ready", protocolVersion: 1, supportedProtocolVersions: [1, 2], maxFrameBytes: ${MAX_RPC_FRAME_BYTES}, maxReassembledFrameBytes: ${MAX_RPC_REASSEMBLED_BYTES} });
    `,
      );
      const disposable = () => ({ dispose() {} });
      const noop = () => {};
      const handlers = new Map<string, () => Promise<unknown>>();
      const workspaceState = new Map<string, unknown>();
      const rememberedSelections: unknown[] = [];
      // The conversation of the saved tab, or the one opened at activation, learned from the layout.
      let conversationId = "saved-conversation";
      let lastSaved: string | undefined;
      if (recovering || failure.startsWith("missing-session")) {
        lastSaved = sessionFile;
        workspaceState.set("chatLayout", {
          layout: {
            tabs: [
              {
                id: "saved-tab",
                root: { kind: "conversation", conversationId: "saved-conversation" },
                focusedConversationId: "saved-conversation",
              },
            ],
            selectedTabId: "saved-tab",
          },
          sessionFiles: { "saved-conversation": sessionFile },
        });
      }
      let warning: string | undefined;
      const errors: string[] = [];
      let store = new HostStore();
      let receiveIntent: (intent: WebviewIntent) => void = noop;

      const sendIntent = (intent: ConversationIntent) =>
        receiveIntent({ kind: "conversation", conversationId, intent });
      let switchedAway = false;
      let switchedBack = false;
      const uri = { fsPath: dir, toString: () => dir };
      const env = {
        env: { language: "en" },
        l10n: { bundle: undefined },
        window: {
          state: { focused: true },
          onDidChangeWindowState: () => ({ dispose() {} }),
          createOutputChannel: () => ({
            name: "test",
            trace: noop,
            debug: noop,
            info: noop,
            warn: noop,
            error: noop,
            dispose: noop,
          }),
          registerWebviewViewProvider: (
            _id: string,
            provider: { resolveWebviewView(view: unknown): void },
          ) => {
            provider.resolveWebviewView({
              webview: {
                cspSource: "test",
                asWebviewUri: () => uri,
                postMessage: (message: HostMessage) => {
                  // Only conversation envelopes belong to the state store.
                  if (message.kind === "layout") {
                    conversationId = message.layout.tabs[0]!.focusedConversationId;
                  }
                  if (message.kind === "conversation") {
                    store.handleMessage(structuredClone(message.message));
                  }
                  // Track both selections as the view receives session updates.
                  const path = store.getSnapshot()?.sessionState?.sessionFile;
                  if (path === freshSessionFile) {
                    switchedAway = true;
                  }
                  if (switchedAway && path === sessionFile) {
                    switchedBack = true;
                  }
                },
                onDidReceiveMessage: (listener: typeof receiveIntent) => {
                  receiveIntent = listener;
                  return disposable();
                },
              },
              onDidChangeVisibility: disposable,
              onDidDispose: disposable,
            });
            return disposable();
          },
          visibleTextEditors: [],
          tabGroups: {
            all: [],
            activeTabGroup: {},
            onDidChangeTabs: disposable,
            onDidChangeTabGroups: disposable,
          },
          onDidChangeActiveTextEditor: disposable,
          onDidChangeVisibleTextEditors: disposable,
          showInformationMessage: noop,
          showWarningMessage: (message: string) => {
            warning = message;
            return new Promise(() => {});
          },
          showErrorMessage: (message: string) => errors.push(message),
        },
        workspace: {
          isTrusted: true,
          workspaceFolders: [{ uri }],
          getConfiguration: () => ({
            get: (key: string, fallback: unknown) =>
              manualFirst && key === "autoStart" ? false : fallback,
          }),
          onDidChangeConfiguration: disposable,
        },
        commands: {
          registerCommand: (id: string, handler: () => Promise<unknown>) => {
            handlers.set(id, handler);
            return disposable();
          },
          executeCommand: async (id: string) => handlers.get(id)?.(),
        },
        Uri: { joinPath: () => uri, file: (fsPath: string) => ({ fsPath }) },
        TabInputText: class {},
        TabInputTextDiff: class {},
      };
      testEnvironment = env;
      const subscriptions: { dispose(): void }[] = [];
      const context = {
        subscriptions,
        extensionUri: uri,
        extension: { id: "pasquale95.oh-my-pi-code", packageJSON: {} },
        globalState: { get: noop, update: async () => {} },
        workspaceState: {
          get: (key: string) => workspaceState.get(key),
          update: async (key: string, value: unknown) => {
            workspaceState.set(key, value);
            // Record only changes of the conversation's saved session file.
            const file = (value as SavedChatRecord).sessionFiles[conversationId];
            if (file !== lastSaved) {
              rememberedSelections.push(file);
            }
            lastSaved = file;
          },
        },
      };
      let attempts = 0;
      const continueLocate = Promise.withResolvers<void>();
      // Let the real child announce ready before start() returns to its caller.
      const spawned = new Set<StdioAgentTransportAdapter>();
      const originalStart = StdioAgentTransportAdapter.prototype.start;
      const start = spyOn(StdioAgentTransportAdapter.prototype, "start").mockImplementation(
        async function (this: StdioAgentTransportAdapter) {
          const ready = Promise.withResolvers<void>();
          const subscription = this.onFrame((frame) => {
            if (frame.type === "ready") {
              ready.resolve();
            }
          });
          const exitSubscription = this.onExit(() => ready.resolve());
          try {
            await originalStart.call(this);
            spawned.add(this);
            await ready.promise;
          } finally {
            subscription.dispose();
            exitSubscription.dispose();
          }
        },
      );
      const locate = spyOn(ProcessCliLocatorAdapter.prototype, "locate").mockImplementation(
        async () => {
          attempts++;
          if (failure === "dispose-start") {
            await continueLocate.promise;
          }
          if (
            (attempts === 2 && failure === "lookup") ||
            (attempts === 1 && failure === "initial-lookup")
          ) {
            throw new CliNotFoundError(
              "Windows command wrappers are unsupported. Select an executable.",
            );
          }
          return {
            command:
              attempts === 2 && failure === "spawn" ? join(dir, "missing-cli") : process.execPath,
            args: [
              cli,
              attempts === 2 && (failure === "connect" || failure === "fresh-connect")
                ? "bad-connect"
                : (attempts === 2 && failure === "partial-connect") ||
                    (attempts <= 2 && failure === "missing-session-connect")
                  ? "partial-connect"
                  : failure.startsWith("restart-model") && attempts > 1
                    ? attempts === 2
                      ? "missing-model"
                      : failure === "restart-model-connect"
                        ? attempts === 3
                          ? "partial-connect"
                          : "idle"
                        : "fresh"
                    : failure === "removed-during-restart" && attempts > 1
                      ? "fresh"
                      : midTurn && attempts === 1
                        ? "streaming"
                        : "idle",
            ],
            cwd: dir,
            env: {},
            version: RECOMMENDED_CLI_VERSION,
          };
        },
      );
      // Activation starts each conversation in the background; keep those startups to await them.
      const startups: Promise<void>[] = [];
      const originalRuntimeStart = SessionRuntime.prototype.start;
      const runtimeStart = spyOn(SessionRuntime.prototype, "start").mockImplementation(function (
        this: SessionRuntime,
      ) {
        const startup = originalRuntimeStart.call(this);
        startups.push(startup);
        return startup;
      });
      try {
        const activating = activate(context as never);
        // The real webview announces readiness after the bridge is registered.
        receiveIntent({ kind: "webviewReady" });
        if (failure === "dispose-start") {
          for (const subscription of subscriptions.splice(0).reverse()) {
            subscription.dispose();
          }
          continueLocate.resolve();
          await activating;
          await Promise.all(startups);
          expect(spawned.size).toBe(0);
          expect(store.getSnapshot()?.connectionState).toBe("locating");
          return;
        }
        await activating;
        await Promise.all(startups);
        if (failure === "initial-lookup") {
          // Check the error survives a view reload and the restart reconnects.
          expect(store.getSnapshot()?.connectionState).toBe("dead");
          expect(store.getSnapshot()?.connectionError).toBe(
            "Windows command wrappers are unsupported. Select an executable.",
          );
          store = new HostStore();
          receiveIntent({ kind: "webviewReady" });
          await waitForState(() => store.getSnapshot()?.connectionState === "dead");
          expect(store.getSnapshot()?.connectionError).toBe(
            "Windows command wrappers are unsupported. Select an executable.",
          );
          await handlers.get("omp.restartCli")!();
          expect(store.getSnapshot()?.connectionState).toBe("ready");
          return;
        }
        if (manualFirst) {
          expect(attempts).toBe(0);
          await handlers.get("omp.restartCli")!();

          expect(attempts).toBe(2);
          // The saved history failed to restore, so the fallback opens the fresh session.
          expect(store.getSnapshot()).toMatchObject({
            connectionState: "ready",
            sessionState: { sessionId: "fresh", sessionFile: freshSessionFile },
            entries: [],
          });
          expect(errors.length).toBeGreaterThan(0);
          return;
        }
        if (unavailable) {
          // Missing selections open a fresh chat silently, without discarding state on failure.
          expect(warning).toBeUndefined();
          if (failure === "missing-session-connect") {
            expect(store.getSnapshot()?.connectionState).toBe("dead");
            expect(lastSaved).toBe(sessionFile);
            expect(rememberedSelections).toEqual([]);
            await handlers.get("omp.restartCli")!();
          } else {
            expect(errors).toEqual([]);
          }
          expect(store.getSnapshot()).toMatchObject({
            connectionState: "ready",
            sessionState: { sessionFile: freshSessionFile },
            entries: [],
          });
          expect(lastSaved).toBe(freshSessionFile);
          expect(rememberedSelections).toEqual([freshSessionFile]);
          expect(warning).toBeUndefined();
          return;
        }
        if (manual) {
          // Missing models recover automatically; unrelated failures must not change the model.
          sendIntent({ kind: "switchSession", path: sessionFile });
          if (failure === "manual-unrelated-error") {
            // An unexplained failure may have left omp in another session, so the chat must restart.
            await waitForState(() => store.getSnapshot()?.connectionState === "dead");
            expect(store.getSnapshot()?.connectionError).toMatch(/restart omp/i);
            expect(warning).toBeUndefined();
          } else if (failure === "manual-fallback-failure") {
            await waitForState(() => errors.length > 0);
            expect(store.getSnapshot()).toMatchObject({
              connectionState: "ready",
              sessionState: { sessionId: "fresh", sessionFile: freshSessionFile },
              entries: [],
            });
            expect(warning).toBeUndefined();
          } else {
            await waitForState(() => warning !== undefined);
            expect(warning).toContain("removed/old-model");
            expect(warning).toContain("available/default-model");
            expect(store.getSnapshot()?.sessionState?.sessionFile).toBe(sessionFile);
            expect(store.getSnapshot()?.entries[0]).toMatchObject({
              message: { content: "Retain this history" },
            });
          }
          return;
        }
        if (recovering) {
          if (failure === "fresh-connect" || failure === "partial-connect") {
            expect(store.getSnapshot()?.connectionState).toBe("dead");
            expect(handlers.has("omp.restartCli")).toBe(true);
            expect(lastSaved).toBe(sessionFile);
            expect(rememberedSelections).toEqual([]);
            store = new HostStore();
            receiveIntent({ kind: "webviewReady" });
            await waitForState(() => store.getSnapshot()?.connectionState === "dead");
            await handlers.get("omp.restartCli")!();
            expect(store.getSnapshot()?.connectionState).toBe("ready");
            expect(store.getSnapshot()?.sessionState?.sessionFile).toBe(sessionFile);
            return;
          }
          if (failure === "removed-during-restore") {
            expect(store.getSnapshot()).toMatchObject({
              connectionState: "ready",
              sessionState: { sessionFile: freshSessionFile },
              entries: [],
            });
            expect(errors).toEqual([]);
            expect(warning).toBeUndefined();
            expect(rememberedSelections).toEqual([freshSessionFile]);
            return;
          }
          if (failure === "resume") {
            // Startup recovery must finish without waiting for the informational popup.
            expect(store.getSnapshot()).toMatchObject({
              connectionState: "ready",
              sessionState: { sessionId: "restart", sessionFile },
            });
            expect(store.getSnapshot()?.entries[0]).toMatchObject({
              message: { content: "Retain this history" },
            });
            expect(warning).toContain("removed/old-model");
            expect(warning).toContain("available/default-model");
            expect(lastSaved).toBe(sessionFile);
          } else {
            expect(store.getSnapshot()).toMatchObject({
              connectionState: "ready",
              sessionState: { sessionId: "fresh", sessionFile: freshSessionFile },
              entries: [],
            });
            expect(errors.length).toBeGreaterThan(0);
          }
          // A reloaded webview must receive the settled state rather than a loading placeholder.
          const recovered = store.getSnapshot();
          store = new HostStore();
          receiveIntent({ kind: "webviewReady" });
          await waitForState(() => !!store.getSnapshot());
          expect(store.getSnapshot()).toEqual(recovered);
          return;
        }
        await waitForState(
          () => !!store.getSnapshot() && (!midTurn || !!store.getSnapshot()?.pendingAsk),
        );
        expect(store.getSnapshot()?.connectionState).toBe("ready");
        expect(store.getSnapshot()?.isStreaming).toBe(midTurn);
        if (failure === "rapid-switch") {
          // Request two selections before allowing the first switch to finish.
          sendIntent({ kind: "switchSession", path: freshSessionFile });
          sendIntent({ kind: "switchSession", path: sessionFile });
          await spawned.values().next().value!.write({ type: "test_release" });

          // The final selection and transcript must belong to the same session.
          await waitForState(() => switchedBack);
          await waitForState(() => store.getSnapshot()?.entries[0]?.type === "message");
          expect(store.getSnapshot()?.entries[0]).toMatchObject({
            message: { content: "Retain this history" },
          });
          return;
        }
        if (failure === "current-session") {
          // Selecting the active session must preserve its running turn and requests.
          const before = store.getSnapshot();
          sendIntent({ kind: "switchSession", path: sessionFile });
          await Promise.resolve();
          expect(store.getSnapshot()).toEqual(before);
          return;
        }
        if (failure === "changed-folders") {
          env.workspace.workspaceFolders.push({
            uri: { fsPath: join(dir, "added"), toString: () => "" },
          });
        }

        // Unavailability must be published synchronously before replacement startup.
        const restarting = handlers.get("omp.restartCli")!();
        if (failure === "concurrent-restart") {
          const duplicate = handlers.get("omp.restartCli")!();
          await Promise.all([restarting, duplicate]);
          expect(attempts).toBe(2);
          expect(store.getSnapshot()?.connectionState).toBe("ready");
          expect(store.getSnapshot()?.sessionState?.sessionFile).toBe(sessionFile);
          return;
        }
        expect(store.getSnapshot()?.connectionState).toBe("starting");
        await restarting;
        if (failure === "changed-folders") {
          const args: string[] = JSON.parse(await readFile(argumentsFile, "utf8"));
          const roots = args.flatMap((arg, index) =>
            arg === "--add-dir" ? [args[index + 1]] : [],
          );
          expect(roots).toEqual([dir, join(dir, "added")]);
          return;
        }
        if (failure === "removed-during-restart") {
          expect(store.getSnapshot()).toMatchObject({
            connectionState: "ready",
            sessionState: { sessionFile: freshSessionFile },
            entries: [],
          });
          expect(errors).toEqual([]);
          expect(warning).toBeUndefined();
          expect(lastSaved).toBe(freshSessionFile);
          return;
        }
        if (failure === "restart-model") {
          expect(store.getSnapshot()).toMatchObject({
            connectionState: "ready",
            sessionState: { sessionFile },
          });
          expect(store.getSnapshot()?.entries[0]).toMatchObject({
            message: { content: "Retain this history" },
          });
          expect(warning).toContain("removed/old-model");
          expect(warning).toContain("available/default-model");
          return;
        }
        const retained = store.getSnapshot()!;
        expect(lastSaved).toBe(sessionFile);
        expect(rememberedSelections).toEqual([sessionFile]);
        expect(retained).toMatchObject({
          connectionState: "dead",
          isStreaming: false,
          activeTools: [],
          pendingApprovals: [],
          pendingAsk: undefined,
          pendingGenericRequests: [],
          pendingQueue: [],
          sessionState: { sessionFile },
        });
        expect(retained.entries[0]).toMatchObject({ message: { content: "Retain this history" } });
        if (midTurn) {
          expect(retained.entries[1]).toMatchObject({
            message: {
              content: [{ type: "text", text: "Keep the partial reply" }],
              stopReason: "error",
            },
          });
        }

        // A fresh webview must receive that same unavailable state and be able to retry.
        store = new HostStore();
        receiveIntent({ kind: "webviewReady" });
        await waitForState(() => !!store.getSnapshot());
        expect(store.getSnapshot()?.connectionState).toBe("dead");
        expect(store.getSnapshot()?.entries).toEqual(retained.entries);
        sendIntent({ kind: "runHostCommand", command: "restartCli" });
        await waitForState(() => store.getSnapshot()?.connectionState === "ready");
        expect(store.getSnapshot()?.sessionState?.sessionFile).toBe(sessionFile);
        expect(store.getSnapshot()?.processExit).toBeUndefined();
      } finally {
        for (const subscription of subscriptions.reverse()) {
          subscription.dispose();
        }
        for (const transport of spawned) {
          transport.dispose();
        }
        await waitForState(() => [...spawned].every((transport) => !transport.alive));
        start.mockRestore();
        runtimeStart.mockRestore();
        locate.mockRestore();
        await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      }
    },
  );
}

test("disabled automatic startup stays stopped until manual start and launch changes require consent", async () => {
  // Supply editor services while keeping the real activation and runtime paths.
  const noop = () => {};
  const disposable = () => ({ dispose() {} });
  const values: Record<string, unknown> = { autoStart: false };
  const handlers = new Map<string, () => Promise<unknown>>();
  const messages: HostMessage[] = [];
  const offers: Array<{
    promise: Promise<{ id: string; title: string } | undefined>;
    resolve(id: string): void;
  }> = [];
  type ConfigurationListener = (event: { affectsConfiguration(key: string): boolean }) => void;
  // Every subscriber hears each change, as in VS Code.
  const listeners = new Set<ConfigurationListener>();
  const changed = (event: Parameters<ConfigurationListener>[0]) =>
    listeners.forEach((listener) => listener(event));
  let receive: (intent: WebviewIntent) => void = noop;
  let configurationDisposed = false;
  const uri = { fsPath: process.cwd(), toString: () => "file:///settings-probe" };
  testEnvironment = {
    env: { language: "en" },
    l10n: { bundle: undefined },
    window: {
      state: { focused: true },
      onDidChangeWindowState: () => ({ dispose() {} }),
      createOutputChannel: () => ({
        name: "test",
        trace: noop,
        debug: noop,
        info: noop,
        warn: noop,
        error: noop,
        dispose: noop,
      }),
      registerWebviewViewProvider: (
        _id: string,
        provider: { resolveWebviewView(view: unknown): void },
      ) => {
        provider.resolveWebviewView({
          webview: {
            asWebviewUri: () => uri,
            postMessage: (message: HostMessage) => messages.push(message),
            onDidReceiveMessage: (listener: typeof receive) => {
              receive = listener;
              return disposable();
            },
          },
          onDidChangeVisibility: disposable,
          onDidDispose: disposable,
        });
        return disposable();
      },
      visibleTextEditors: [],
      tabGroups: {
        all: [],
        activeTabGroup: {},
        onDidChangeTabs: disposable,
        onDidChangeTabGroups: disposable,
      },
      onDidChangeActiveTextEditor: disposable,
      onDidChangeVisibleTextEditors: disposable,
      showInformationMessage: (
        _message: string,
        ...actions: Array<{ id: string; title: string }>
      ) => {
        if (actions.some((action) => action.id === "restart")) {
          const offer = Promise.withResolvers<{ id: string; title: string } | undefined>();
          offers.push({
            promise: offer.promise,
            resolve: (id) => offer.resolve(actions.find((action) => action.id === id)),
          });
          return offer.promise;
        }
        return Promise.resolve(undefined);
      },
      showWarningMessage: noop,
      showErrorMessage: noop,
    },
    workspace: {
      isTrusted: true,
      workspaceFolders: [{ uri }],
      getConfiguration: () => ({
        get: (key: string, fallback: unknown) => values[key] ?? fallback,
      }),
      onDidChangeConfiguration: (listener: ConfigurationListener) => {
        listeners.add(listener);
        return {
          dispose: () => {
            configurationDisposed = true;
            listeners.delete(listener);
          },
        };
      },
    },
    commands: {
      registerCommand: (id: string, handler: () => Promise<unknown>) => {
        handlers.set(id, handler);
        return disposable();
      },
      executeCommand: async (id: string) => handlers.get(id)?.(),
    },
    Uri: { joinPath: () => uri, file: (fsPath: string) => ({ fsPath }) },
    TabInputText: class {},
    TabInputTextDiff: class {},
  };
  const subscriptions: { dispose(): void }[] = [];
  let lookups = 0;
  const locate = spyOn(ProcessCliLocatorAdapter.prototype, "locate").mockImplementation(
    async () => {
      lookups++;
      throw new CliNotFoundError();
    },
  );
  try {
    await activate({
      subscriptions,
      extensionUri: uri,
      extension: { id: "pasquale95.oh-my-pi-code", packageJSON: {} },
      workspaceState: { get: noop, update: async () => {} },
      globalState: { get: noop, update: async () => {} },
    } as never);
    receive({ kind: "webviewReady" });
    expect(lookups).toBe(0);
    // The page learns about the star card before drawing the tabs so tips never flash first.
    const starCardIndex = messages.findIndex((message) => message.kind === "starCard");
    const layoutIndex = messages.findIndex((message) => message.kind === "layout");
    expect(starCardIndex).toBeGreaterThanOrEqual(0);
    expect(starCardIndex).toBeLessThan(layoutIndex);
    expect(messages).toContainEqual(
      expect.objectContaining({
        kind: "conversation",
        message: expect.objectContaining({
          kind: "snapshot",
          state: expect.objectContaining({ connectionState: "dead" }),
        }),
      }),
    );

    // A manual start is available even though automatic startup is disabled.
    await handlers.get("omp.restartCli")!();
    expect(lookups).toBe(1);
    values.autoStart = true;
    changed?.({ affectsConfiguration: (key) => key === "omp.autoStart" });
    expect(lookups).toBe(1);

    // Coalesce a multi-key edit, and leave the current process alone on Later.
    values.cliPath = "/new/omp";
    values.additionalArgs = ["--verbose"];
    changed?.({
      affectsConfiguration: (key) => key === "omp.cliPath" || key === "omp.additionalArgs",
    });
    expect(offers).toHaveLength(1);
    expect(lookups).toBe(1);
    offers[0]!.resolve("later");
    await Promise.resolve();
    expect(lookups).toBe(1);
    values.additionalArgs = [];
    changed?.({ affectsConfiguration: (key) => key === "omp.additionalArgs" });
    offers[1]!.resolve("restart");
    await waitForState(() => lookups === 2);

    for (const subscription of subscriptions.splice(0).reverse()) {
      subscription.dispose();
    }
    expect(configurationDisposed).toBe(true);
    expect(lookups).toBe(2);
  } finally {
    for (const subscription of subscriptions) {
      subscription.dispose();
    }
    locate.mockRestore();
  }
});

for (const autoStart of [true, false]) {
  test(`automatic startup ${autoStart ? "starts" : "leaves stopped"} every pane of a restored split tab`, async () => {
    // Supply editor services while keeping the real activation and runtime paths.
    const noop = () => {};
    const disposable = () => ({ dispose() {} });
    const messages: HostMessage[] = [];
    let receive: (intent: WebviewIntent) => void = noop;
    const uri = { fsPath: process.cwd(), toString: () => "file:///restored-panes" };
    const leaf = (conversationId: string) => ({ kind: "conversation" as const, conversationId });
    // A | (B / C), saved with the lower right pane focused.
    const savedTab: SavedChatRecord["layout"]["tabs"][number] = {
      id: "saved-tab",
      root: {
        kind: "split",
        id: "outer",
        direction: "right",
        ratio: 0.3,
        first: leaf("left"),
        second: {
          kind: "split",
          id: "inner",
          direction: "down",
          ratio: 0.6,
          first: leaf("top"),
          second: leaf("bottom"),
        },
      },
      focusedConversationId: "bottom",
    };
    const savedLayout = { tabs: [savedTab], selectedTabId: "saved-tab" };
    testEnvironment = {
      env: { language: "en" },
      l10n: { bundle: undefined },
      window: {
        state: { focused: true },
        onDidChangeWindowState: () => ({ dispose() {} }),
        createOutputChannel: () => ({
          name: "test",
          trace: noop,
          debug: noop,
          info: noop,
          warn: noop,
          error: noop,
          dispose: noop,
        }),
        registerWebviewViewProvider: (
          _id: string,
          provider: { resolveWebviewView(view: unknown): void },
        ) => {
          provider.resolveWebviewView({
            webview: {
              asWebviewUri: () => uri,
              postMessage: (message: HostMessage) => messages.push(message),
              onDidReceiveMessage: (listener: typeof receive) => {
                receive = listener;
                return disposable();
              },
            },
            onDidChangeVisibility: disposable,
            onDidDispose: disposable,
          });
          return disposable();
        },
        visibleTextEditors: [],
        tabGroups: {
          all: [],
          activeTabGroup: {},
          onDidChangeTabs: disposable,
          onDidChangeTabGroups: disposable,
        },
        onDidChangeActiveTextEditor: disposable,
        onDidChangeVisibleTextEditors: disposable,
        showInformationMessage: noop,
        showWarningMessage: noop,
        showErrorMessage: noop,
      },
      workspace: {
        isTrusted: true,
        workspaceFolders: [{ uri }],
        getConfiguration: () => ({
          get: (key: string, fallback: unknown) => (key === "autoStart" ? autoStart : fallback),
        }),
        onDidChangeConfiguration: disposable,
      },
      commands: { registerCommand: disposable, executeCommand: async () => undefined },
      Uri: { joinPath: () => uri, file: (fsPath: string) => ({ fsPath }) },
      TabInputText: class {},
      TabInputTextDiff: class {},
    };
    const subscriptions: { dispose(): void }[] = [];
    let lookups = 0;
    // A lookup that never settles stands for a CLI still starting, such as one waiting on a dialog.
    const locate = spyOn(ProcessCliLocatorAdapter.prototype, "locate").mockImplementation(
      async () => {
        lookups++;
        return new Promise<never>(() => {});
      },
    );
    try {
      await activate({
        subscriptions,
        extensionUri: uri,
        extension: { id: "pasquale95.oh-my-pi-code", packageJSON: {} },
        globalState: { get: noop, update: async () => {} },
        workspaceState: {
          get: () => ({ layout: savedLayout, sessionFiles: {} }),
          update: async () => {},
        },
      } as never);
      receive({ kind: "webviewReady" });

      // Activation ends while every pane is still starting, so VS Code can open the view;
      // each pane starts, or each waits for a manual start.
      expect(lookups).toBe(autoStart ? 3 : 0);
      // The page gets the whole saved tree and focused pane, then the state of every pane.
      expect(messages).toContainEqual({ kind: "layout", layout: savedLayout });
      const stated = messages.flatMap((message) =>
        message.kind === "conversation" && message.message.kind === "snapshot"
          ? [message.conversationId]
          : [],
      );
      expect([...new Set(stated)].sort()).toEqual(["bottom", "left", "top"]);
    } finally {
      for (const subscription of subscriptions) {
        subscription.dispose();
      }
      locate.mockRestore();
    }
  });
}

test("the untrusted-workspace hint escapes the text its translation bundle supplies", async () => {
  // An untrusted workspace defers activation and renders the trust notice instead.
  const noop = () => {};
  const disposable = () => ({ dispose() {} });
  const rendered: string[] = [];
  testEnvironment = {
    env: { language: "en" },
    l10n: { bundle: undefined },
    window: {
      createOutputChannel: () => ({
        name: "test",
        trace: noop,
        debug: noop,
        info: noop,
        warn: noop,
        error: noop,
        dispose: noop,
      }),
      registerWebviewViewProvider: (
        _id: string,
        provider: { resolveWebviewView(view: unknown): void },
      ) => {
        provider.resolveWebviewView({
          webview: {
            set html(value: string) {
              rendered.push(value);
            },
          },
          onDidDispose: disposable,
        });
        return disposable();
      },
    },
    workspace: {
      isTrusted: false,
      onDidGrantWorkspaceTrust: disposable,
      getConfiguration: () => ({ get: () => undefined }),
    },
    commands: { registerCommand: disposable, executeCommand: async () => undefined },
  };
  const subscriptions: { dispose(): void }[] = [];
  // The translation bundle belongs to the display language, so the test installs one directly.
  l10n.config({
    contents: {
      "{0} is disabled in untrusted workspaces. Grant workspace trust to continue.":
        "<img src=x onerror=alert(1)>",
    },
  });
  try {
    await activate({
      subscriptions,
      extensionUri: { fsPath: "/ext" },
      workspaceState: {},
    } as never);

    // The bundle's markup reaches the document as text, never as an element.
    expect(rendered).toHaveLength(1);
    expect(rendered[0]).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(rendered[0]).not.toContain("<img");
  } finally {
    l10n.config({ contents: {} });
    for (const subscription of subscriptions) {
      subscription.dispose();
    }
  }
});

test("the display language setting loads that language's catalog at activation", async () => {
  // VS Code runs in English and the setting asks for Italian, so the catalog comes from the extension's own files.
  const noop = () => {};
  const disposable = () => ({ dispose() {} });
  const rendered: string[] = [];
  testEnvironment = {
    env: { language: "en" },
    l10n: { bundle: undefined },
    window: {
      createOutputChannel: () => ({
        name: "test",
        trace: noop,
        debug: noop,
        info: noop,
        warn: noop,
        error: noop,
        dispose: noop,
      }),
      registerWebviewViewProvider: (
        _id: string,
        provider: { resolveWebviewView(view: unknown): void },
      ) => {
        provider.resolveWebviewView({
          webview: {
            set html(value: string) {
              rendered.push(value);
            },
          },
          onDidDispose: disposable,
        });
        return disposable();
      },
    },
    workspace: {
      isTrusted: false,
      onDidGrantWorkspaceTrust: disposable,
      getConfiguration: () => ({
        get: (key: string) => (key === "omp.language" ? "it" : undefined),
      }),
    },
    commands: { registerCommand: disposable, executeCommand: async () => undefined },
  };
  const subscriptions: { dispose(): void }[] = [];
  try {
    await activate({
      subscriptions,
      extensionUri: { fsPath: process.cwd() },
      workspaceState: {},
    } as never);

    expect(rendered).toHaveLength(1);
    expect(rendered[0]).toContain("disattivato nelle aree di lavoro non attendibili");
  } finally {
    l10n.config({ contents: {} });
    for (const subscription of subscriptions) {
      subscription.dispose();
    }
  }
});

for (const notice of ["open", "replaced", "closed", "never opened"] as const) {
  test(`granting trust starts the chat when the notice is ${notice}`, async () => {
    // Like VS Code, the host allows one provider per view and never re-resolves an open one.
    const noop = () => {};
    const disposable = () => ({ dispose() {} });
    type Provider = { resolveWebviewView(view: unknown): void };
    let provider: Provider | undefined;
    const registeredOptions: unknown[] = [];
    let grantTrust: () => Promise<void> = async () => {};
    const uri = { fsPath: process.cwd(), toString: () => "file:///trust-probe" };
    testEnvironment = {
      env: { language: "en" },
      l10n: { bundle: undefined },
      window: {
        state: { focused: true },
        onDidChangeWindowState: () => ({ dispose() {} }),
        createOutputChannel: () => ({
          name: "test",
          trace: noop,
          debug: noop,
          info: noop,
          warn: noop,
          error: noop,
          dispose: noop,
        }),
        registerWebviewViewProvider: (id: string, next: Provider, options: unknown) => {
          if (provider) {
            throw new Error(`View provider for '${id}' already registered`);
          }
          provider = next;
          registeredOptions.push(options);
          return {
            dispose: () => {
              if (provider === next) {
                provider = undefined;
              }
            },
          };
        },
        visibleTextEditors: [],
        tabGroups: {
          all: [],
          activeTabGroup: {},
          onDidChangeTabs: disposable,
          onDidChangeTabGroups: disposable,
        },
        onDidChangeActiveTextEditor: disposable,
        onDidChangeVisibleTextEditors: disposable,
        showInformationMessage: noop,
        showWarningMessage: noop,
        showErrorMessage: noop,
      },
      workspace: {
        isTrusted: false,
        onDidGrantWorkspaceTrust: (listener: typeof grantTrust) => {
          grantTrust = listener;
          return disposable();
        },
        workspaceFolders: [{ uri }],
        getConfiguration: () => ({
          get: (key: string, fallback: unknown) => (key === "autoStart" ? false : fallback),
        }),
        onDidChangeConfiguration: disposable,
      },
      commands: { registerCommand: disposable, executeCommand: async () => undefined },
      Uri: { joinPath: () => uri, file: (fsPath: string) => ({ fsPath }) },
      TabInputText: class {},
      TabInputTextDiff: class {},
    };

    /** Builds a view that records its page and messages, and can be closed. */
    const openView = () => {
      const messages: HostMessage[] = [];
      const closeListeners = new Set<() => void>();
      let receive: (intent: WebviewIntent) => void = noop;
      const view = {
        webview: {
          html: "",
          options: {},
          asWebviewUri: () => uri,
          postMessage: (message: HostMessage) => messages.push(message),
          onDidReceiveMessage: (listener: typeof receive) => {
            receive = listener;
            return disposable();
          },
        },
        onDidChangeVisibility: disposable,
        onDidDispose: (listener: () => void) => {
          closeListeners.add(listener);
          return { dispose: () => closeListeners.delete(listener) };
        },
      };
      provider!.resolveWebviewView(view);

      return {
        view,
        messages,
        closeListeners,
        ready: () => receive({ kind: "webviewReady" }),
        close: () => closeListeners.forEach((listener) => listener()),
      };
    };

    const subscriptions: { dispose(): void }[] = [];
    try {
      await activate({
        subscriptions,
        extensionUri: uri,
        extension: { id: "pasquale95.oh-my-pi-code", packageJSON: {} },
        workspaceState: { get: noop, update: async () => {} },
        globalState: { get: noop, update: async () => {} },
      } as never);
      const old = notice === "replaced" ? openView() : undefined;
      const first = notice === "never opened" ? undefined : openView();
      const noticeHtml = first?.view.webview.html;
      if (notice === "closed") {
        first!.close();
      }
      // The old view can close after its replacement opened.
      old?.close();
      await grantTrust();

      // An open notice becomes the chat; a closed view is left alone and the next one is the chat.
      if (notice === "closed") {
        expect(first!.view.webview.html).toBe(noticeHtml!);
      }
      const chat = notice === "open" || notice === "replaced" ? first! : openView();
      expect(chat.view.webview.html).toContain("__OMP_SETTINGS__");
      expect(chat.view.webview.options).toMatchObject({ enableScripts: true });
      chat.ready();
      expect(chat.messages.some((message) => message.kind === "layout")).toBe(true);

      // The notice stops listening to the view, and both providers keep a hidden page alive.
      expect(chat.closeListeners.size).toBe(1);
      const kept = { webviewOptions: { retainContextWhenHidden: true } };
      expect(registeredOptions).toEqual([kept, kept]);

      // Closing the chat and opening it again shows the chat, not the notice.
      chat.close();
      const reopened = openView();
      expect(reopened.view.webview.html).toContain("__OMP_SETTINGS__");
      reopened.ready();
      expect(reopened.messages.some((message) => message.kind === "layout")).toBe(true);
    } finally {
      for (const subscription of subscriptions) {
        subscription.dispose();
      }
    }
  });
}
