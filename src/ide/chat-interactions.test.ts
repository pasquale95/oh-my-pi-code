// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { beforeAll, expect, mock, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationRegistry } from "../application/conversation-registry";
import { SavedChat } from "../application/saved-chat";
import { TabLayout } from "../application/tab-layout";
import type {
  ConversationIntent,
  ConversationMessage,
  WebviewIntent,
} from "../protocol/webview-messages";
import { HostStore } from "../ui/state/store";
import type { ChatInteractions as ChatInteractionsType } from "./chat-interactions";

// VS Code supplies Disposable at runtime; the test installs its equivalent before import.
mock.module("vscode", () => ({
  Disposable: {
    from: (...disposables: Array<{ dispose(): void }>) => ({
      dispose: () => disposables.forEach((disposable) => disposable.dispose()),
    }),
  },
}));

let ChatInteractions: typeof ChatInteractionsType;
beforeAll(async () => {
  ({ ChatInteractions } = await import("./chat-interactions"));
});

/** Creates an editor boundary whose commands and view can be exercised directly. */
function setup(post?: (message: ConversationMessage) => void) {
  const handlers = new Map<string, (...args: unknown[]) => Promise<void> | void>();
  const messages: unknown[] = [];
  const messageTargets: string[] = [];
  const warnings: string[] = [];
  const executed: Array<{ id: string; args: unknown[] }> = [];
  const errors: string[] = [];
  let connection = "ready";
  const popups: string[] = [];
  const prompts: string[] = [];
  // Every dialog's message with the items it offered, labels included.
  const dialogs: Array<{ message: string; items: Array<{ id: string; title: string }> }> = [];
  // The picked action's stable id, or a function that runs while the dialog is on screen.
  let answer: string | undefined | (() => string | undefined);
  let busy = false;
  let listener: ((intent: WebviewIntent) => void) | undefined;
  let showQuickPick: (
    items: readonly unknown[],
    options?: { placeHolder?: string },
  ) => Promise<unknown> = async () => undefined;
  let workingFolder = "/workspace";
  // The thinking levels omp reports for the model; undefined stands for an omp that reports none.
  let thinkingLevels: string[] | undefined;
  let sessionId = "session-1";
  const infos: string[] = [];
  const terminalCommands: string[] = [];
  const terminals: Array<{ name: string; show(): void; sendText(text: string): void }> = [];
  const terminalFolders: (string | undefined)[] = [];
  // The native file picker's answer: picked file paths, or undefined when cancelled.
  let pickedFiles: string[] | undefined;
  const env = {
    Uri: { file: (fsPath: string) => ({ fsPath }) },
    commands: {
      registerCommand(id: string, handler: (...args: unknown[]) => Promise<void> | void) {
        handlers.set(id, handler);
        return { dispose: () => handlers.delete(id) };
      },
      async executeCommand(id: string, ...args: unknown[]) {
        executed.push({ id, args });
        await handlers.get(id)?.(...args);
      },
    },
    window: {
      showQuickPick: (items: readonly unknown[], options?: { placeHolder?: string }) =>
        showQuickPick(items, options),
      showOpenDialog: async () => pickedFiles?.map((fsPath) => ({ fsPath })),
      showInformationMessage: (message: string) => infos.push(message),
      showErrorMessage: (message: string) => popups.push(message),
      // The dialog answers with the item whose stable id the test picked, label aside.
      showWarningMessage: async (
        message: string,
        _options: unknown,
        ...items: Array<{ id: string; title: string }>
      ) => {
        prompts.push(message);
        dialogs.push({ message, items });
        const picked = typeof answer === "function" ? answer() : answer;
        return picked === undefined ? undefined : items.find((item) => item.id === picked);
      },
      terminals,
      createTerminal: ({ name, cwd }: { name: string; cwd?: string }) => {
        terminalFolders.push(cwd);
        const terminal = {
          name,
          show() {},
          sendText: (text: string) => terminalCommands.push(text),
        };
        terminals.push(terminal);
        return terminal;
      },
    },
  };
  const editor = {
    activeFile: (): string | undefined => "/workspace/src/extension.ts",
    selection: (): { path: string; startLine: number; endLine: number; text: string } | undefined =>
      undefined,
    validateMentionPaths: async (paths: readonly string[]): Promise<readonly string[]> =>
      paths.filter((path) => path.endsWith(".ts")),
  };
  const view = {
    bridge: (conversationId: string) => ({
      post: (message: ConversationMessage) => {
        messages.push(message);
        messageTargets.push(conversationId);
        post?.(message);
      },
    }),
    onIntent: (callback: (intent: WebviewIntent) => void) => {
      listener = callback;
      return {
        dispose: () => {
          listener = undefined;
        },
      };
    },
  };
  const modelChanges: string[] = [];
  const controller = (name: string) => ({
    snapshot: () => ({
      connectionState: connection,
      isStreaming: busy,
      pendingApprovals: [],
      pendingGenericRequests: [],
      sessionState: { sessionId, thinkingLevels, paused },
    }),
    getAvailableModels: async () => [{ name: "Example", provider: "provider", id: "model" }],
    setModel: async (provider: string, model: string) => {
      modelChanges.push(`${name}:${provider}/${model}`);
    },
    setThinkingLevel: async (level: string) => {
      modelChanges.push(`${name}:${level}`);
    },
  });
  const received: ConversationIntent[] = [];
  let starts = 0;
  let paused = false;
  const extraWorkspaces = new Map<string, { workingFolder: string }>();
  const runtime = {
    controller: controller("first") as Record<string, unknown> | undefined,
    handleIntent: async (intent: ConversationIntent) => {
      received.push(intent);
    },
    resendSnapshot: () => {},
    start: async () => {
      starts++;
    },
    dispose: () => {},
  };
  const workspace = {
    get workingFolder() {
      return workingFolder;
    },
    all: () => [workingFolder],
    resolve: (path: string) => path,
    reference: (path: string) => path.replace(`${workingFolder}/`, ""),
    select: () => {},
  };
  const registry = new ConversationRegistry(
    (id) =>
      ({
        id,
        runtime,
        workspace: extraWorkspaces.get(id) ?? workspace,
        editor,
        // A closed conversation disposes its runtime, as the extension wires it.
        dispose: () => runtime.dispose(),
      }) as never,
    { info: () => {} } as never,
  );
  const settingWrites: Array<{ name: string; value: unknown }> = [];
  let starOpens = 0;
  let starSnoozes = 0;
  let starDismissals = 0;
  const saved = new SavedChat(undefined, async () => {});
  const layout = new TabLayout(registry, () => {}, saved);
  const first = layout.open();
  const interactions = new ChatInteractions(
    env as never,
    {
      error: (message: string) => errors.push(message),
      warn: (message: string) => warnings.push(message),
    } as never,
    registry,
    layout,
    view as never,
    "pasquale95.oh-my-pi-code",
    { set: async (name: string, value: unknown) => settingWrites.push({ name, value }) } as never,
    {
      open: async () => void starOpens++,
      snooze: async () => void starSnoozes++,
      dismiss: async () => void starDismissals++,
    } as never,
  );

  return {
    starOpens: () => starOpens,
    starSnoozes: () => starSnoozes,
    starDismissals: () => starDismissals,
    handlers,
    errors,
    popups,
    dialogs,
    messages,
    messageTargets,
    prompts,
    setPaused: (value: boolean) => {
      paused = value;
    },
    setBusy: (value: boolean) => {
      busy = value;
    },
    setConnection: (value: string) => {
      connection = value;
    },
    setThinkingLevels: (value: string[] | undefined) => {
      thinkingLevels = value;
    },
    setSessionId: (value: string) => {
      sessionId = value;
    },
    infos,
    setAnswer: (value: string | undefined | (() => string | undefined)) => {
      answer = value;
    },
    warnings,
    executed,
    first,
    layout,
    saved,
    starts: () => starts,
    editor,
    runtime,
    controller,
    modelChanges,
    terminals,
    terminalCommands,
    terminalFolders,
    setWorkingFolder: (folder: string) => {
      workingFolder = folder;
    },
    extraWorkspaces,
    interactions,
    settingWrites,
    registry,
    received,
    setPicker: (
      picker: (items: readonly unknown[], options?: { placeHolder?: string }) => Promise<unknown>,
    ) => {
      showQuickPick = picker;
    },
    setPickedFiles: (paths: string[] | undefined) => {
      pickedFiles = paths;
    },
    emit: (intent: WebviewIntent) => listener?.(intent),
    // Sends a conversation's intent inside its envelope.
    emitFor: (conversationId: string, intent: ConversationIntent) =>
      listener?.({ kind: "conversation", conversationId, intent }),
  };
}

test("commands act on an explicit or the focused conversation and ignore an unknown id", async () => {
  const state = setup();
  // A second conversation with its own working folder.
  state.extraWorkspaces.set("b", { workingFolder: "/other" });
  state.registry.create("b");

  // No id uses the focused conversation; an explicit id wins; an unknown id does nothing.
  await state.handlers.get("omp.runInTerminal")!();
  await state.handlers.get("omp.runInTerminal")!("b");
  await state.handlers.get("omp.runInTerminal")!("missing");
  expect(state.terminalFolders).toEqual(["/workspace", "/other"]);
  state.interactions.dispose();
});

test("the hotkeys command opens the keybindings editor filtered to this extension", async () => {
  const state = setup();
  await state.handlers.get("omp.showHotkeys")!();
  // The filter argument keeps the editor on the shortcuts this extension contributes.
  expect(state.executed).toEqual([
    { id: "workbench.action.openGlobalKeybindings", args: ["@ext:pasquale95.oh-my-pi-code"] },
  ]);
  state.interactions.dispose();
});

test.each(["omp.compact", "omp.handoff"])(
  "a failed %s shows no pop-up, because the chat shows the error",
  async (command) => {
    const state = setup();
    const method = command === "omp.compact" ? "compact" : "handoff";
    state.runtime.controller = {
      [method]: async () => {
        throw new Error("failed");
      },
    };
    await state.handlers.get(command)!();
    expect(state.popups).toHaveLength(0);
    state.interactions.dispose();
  },
);

test("context commands attach the selected context and focus the composer", async () => {
  const state = setup();
  await state.handlers.get("omp.addToChat")!();
  expect(state.messages).toEqual([
    {
      kind: "addContextChip",
      chip: { kind: "openedFile", path: "/workspace/src/extension.ts" },
    },
    { kind: "focusComposer" },
  ]);

  // A selection takes precedence over the active file for the combined command.
  state.messages.length = 0;
  state.editor.selection = () => ({
    path: "/workspace/src/file.ts",
    startLine: 2,
    endLine: 4,
    text: "selected",
  });
  await state.handlers.get("omp.addToChat")!();
  expect(state.messages).toEqual([
    {
      kind: "addContextChip",
      chip: {
        kind: "selection",
        path: "/workspace/src/file.ts",
        startLine: 2,
        endLine: 4,
      },
    },
    { kind: "focusComposer" },
  ]);

  // Missing context still focuses the composer without adding a chip.
  state.messages.length = 0;
  state.editor.activeFile = () => undefined;
  state.editor.selection = () => undefined;
  await state.handlers.get("omp.addFileToChat")!();
  await state.handlers.get("omp.addSelectionToChat")!();
  expect(state.messages).toEqual([{ kind: "focusComposer" }, { kind: "focusComposer" }]);
  state.interactions.dispose();
});

test("cancelled model and thinking pickers leave the session unchanged", async () => {
  const state = setup();
  await state.handlers.get("omp.pickModel")!();
  await state.handlers.get("omp.pickThinkingLevel")!();
  expect(state.modelChanges).toEqual([]);
  state.interactions.dispose();
});

test("the thinking picker shows translated labels and applies the level", async () => {
  // The host installs the display language's bundle before a picker opens.
  l10n.config({ contents: { High: "Alto", "Pick a thinking level": "Scegli un livello" } });
  try {
    const state = setup();
    let items: readonly { label: string; level: string }[] = [];
    let placeHolder: string | undefined;
    state.setPicker((picked, options) => {
      items = picked as typeof items;
      placeHolder = options?.placeHolder;
      return Promise.resolve(items.find((item) => item.level === "high"));
    });
    await state.handlers.get("omp.pickThinkingLevel")!();

    // The label is translated and only shown; the level is what the session receives.
    expect(items.find((item) => item.level === "high")?.label).toBe("Alto");
    expect(placeHolder).toBe("Scegli un livello");
    expect(state.modelChanges).toEqual(["first:high"]);
    state.interactions.dispose();
  } finally {
    l10n.config({ contents: {} });
  }
});

test("the thinking picker offers omp's levels for the model, in omp's order", async () => {
  const state = setup();
  state.setThinkingLevels(["off", "low", "high", "persistent", "auto"]);
  let levels: string[] = [];
  state.setPicker((picked) => {
    const items = picked as readonly { label: string; level: string }[];
    levels = items.map((item) => item.level);
    return Promise.resolve(items.find((item) => item.level === "persistent"));
  });

  await state.handlers.get("omp.pickThinkingLevel")!();

  expect(levels).toEqual(["off", "low", "high", "persistent", "auto"]);
  expect(state.modelChanges).toEqual(["first:persistent"]);
  state.interactions.dispose();
});

test("a model without thinking levels gets a notice instead of a picker", async () => {
  const state = setup();
  state.setThinkingLevels([]);
  let opened = false;
  state.setPicker(() => {
    opened = true;
    return Promise.resolve(undefined);
  });

  await state.handlers.get("omp.pickThinkingLevel")!();

  expect(opened).toBe(false);
  expect(state.infos).toEqual(["The current model has no thinking levels."]);
  expect(state.modelChanges).toEqual([]);
  state.interactions.dispose();
});

test("a pick is dropped when the model or session changes while the picker is open", async () => {
  // The model switches and no longer offers the picked level.
  const dropped = setup();
  dropped.setThinkingLevels(["off", "high", "max"]);
  dropped.setPicker((picked) => {
    dropped.setThinkingLevels(["off", "high"]);
    const items = picked as readonly { level: string }[];
    return Promise.resolve(items.find((item) => item.level === "max"));
  });
  await dropped.handlers.get("omp.pickThinkingLevel")!();
  expect(dropped.modelChanges).toEqual([]);
  dropped.interactions.dispose();

  // The conversation moves to another session controller.
  const swapped = setup();
  swapped.setPicker((picked) => {
    swapped.runtime.controller = swapped.controller("second");
    const items = picked as readonly { level: string }[];
    return Promise.resolve(items.find((item) => item.level === "high"));
  });
  await swapped.handlers.get("omp.pickThinkingLevel")!();
  expect(swapped.modelChanges).toEqual([]);
  swapped.interactions.dispose();

  // The same controller switches to another session that offers the same levels.
  const switched = setup();
  switched.setPicker((picked) => {
    switched.setSessionId("session-2");
    const items = picked as readonly { level: string }[];
    return Promise.resolve(items.find((item) => item.level === "high"));
  });
  await switched.handlers.get("omp.pickThinkingLevel")!();
  expect(switched.modelChanges).toEqual([]);
  switched.interactions.dispose();
});

test("the model picker translates its hint and applies the picked model", async () => {
  // The host installs the display language's bundle before a picker opens.
  l10n.config({ contents: { "Pick a model": "Scegli un modello" } });
  try {
    const state = setup();
    let placeHolder: string | undefined;
    state.setPicker((items, options) => {
      placeHolder = options?.placeHolder;

      return Promise.resolve(items[0]);
    });
    await state.handlers.get("omp.pickModel")!();

    // The hint is translated; the model travels as data, never as the shown label.
    expect(placeHolder).toBe("Scegli un modello");
    expect(state.modelChanges).toEqual(["first:provider/model"]);
    state.interactions.dispose();
  } finally {
    l10n.config({ contents: {} });
  }
});

test("a model choice targets the controller active after the picker closes", async () => {
  const state = setup();
  const pickerOpened = Promise.withResolvers<void>();
  const choice = Promise.withResolvers<unknown>();
  state.setPicker(() => {
    pickerOpened.resolve();
    return choice.promise;
  });
  // Switching while the picker is open must not apply its choice to the old controller.
  const choosing = state.handlers.get("omp.pickModel")!();
  await pickerOpened.promise;
  state.runtime.controller = state.controller("replacement");
  choice.resolve({ model: { provider: "provider", id: "model" } });
  await choosing;
  expect(state.modelChanges).toEqual(["replacement:provider/model"]);
  state.interactions.dispose();
});
test("terminal commands use a new terminal in the current working folder", async () => {
  const state = setup();
  await state.handlers.get("omp.runInTerminal")!();
  state.setWorkingFolder("/workspace/other");
  await state.handlers.get("omp.openOmpSettings")!();
  expect(state.terminals.map((terminal) => terminal.name)).toEqual([
    "Oh My Pi Code",
    "Oh My Pi Code",
  ]);
  expect(state.terminalFolders).toEqual(["/workspace", "/workspace/other"]);
  expect(state.terminalCommands).toEqual(["omp", "omp"]);
  state.interactions.dispose();
});

test("disposal disconnects the webview and unregisters commands", async () => {
  const state = setup();
  state.emitFor(state.first.id, { kind: "openFile", path: "file.ts" });
  expect(state.received).toEqual([{ kind: "openFile", path: "file.ts" }]);
  state.interactions.dispose();
  await state.handlers.get("omp.addToChat")?.();
  state.emitFor(state.first.id, { kind: "openFile", path: "file.ts" });
  expect(state.messages).toEqual([]);
  expect(state.received).toEqual([{ kind: "openFile", path: "file.ts" }]);
  expect(state.handlers.has("omp.addToChat")).toBe(false);
});

test.each([
  "requestMentions",
  "requestModels",
  "requestSessionStats",
  "requestContextBreakdown",
  "requestSessions",
] as const)(
  "a failed %s rejects its view request immediately without exposing adapter data",
  async (kind) => {
    // Connect the real request owner to a failing host operation.
    const store = new HostStore();
    const state = setup((message) => store.handleMessage(message));
    store.sendIntent = (intent) => state.emitFor(state.first.id, intent);
    state.runtime.handleIntent = async () => {
      throw new Error("sensitive adapter data");
    };

    // Start the query through its public API rather than manufacturing a request id.
    const pending =
      kind === "requestMentions"
        ? store.requestMentions().catalog
        : kind === "requestModels"
          ? store.requestModels()
          : kind === "requestSessionStats"
            ? store.requestSessionStats()
            : kind === "requestContextBreakdown"
              ? store.requestContextBreakdown()
              : store.requestSessions();

    // Failure must reach the view before its safety timeout.
    let failure: unknown;
    void pending.catch((error: unknown) => {
      failure = error;
    });
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 0);
    await promise;
    expect(state.errors).toEqual([`Webview intent failed: ${kind}`]);
    expect(failure).toBeInstanceOf(Error);
    expect(JSON.stringify(state.messages)).not.toContain("sensitive adapter data");
    state.interactions.dispose();
  },
);

test.each([false, true])(
  "a goal action omp refuses tells the user why, unless its connection was replaced (%p)",
  async (isReplaced) => {
    // omp refuses to resume the goal, and its connection may be replaced meanwhile.
    const state = setup();
    state.runtime.handleIntent = async () => {
      if (isReplaced) {
        state.runtime.controller = undefined;
      }
      throw new Error("Exit plan mode before starting a goal.");
    };

    // Let the detached request settle.
    state.emitFor(state.first.id, { kind: "goal", op: "budget", requestId: "b", goalId: "g" });
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 0);
    await promise;

    // The budget field hears of the refusal in both cases.
    expect(state.messages).toContainEqual({ kind: "requestFailed", requestId: "b" });

    // Only the reason of the current connection is worth a message.
    expect(state.popups).toEqual(
      isReplaced
        ? []
        : ["Oh My Pi Code: could not update the goal — Exit plan mode before starting a goal."],
    );
    state.interactions.dispose();
  },
);

test.each([false, true])(
  "a pause omp refuses tells the user why, unless its connection was replaced (%p)",
  async (isReplaced) => {
    // An omp without the command refuses it, and its connection may be replaced meanwhile.
    const state = setup();
    state.runtime.handleIntent = async () => {
      if (isReplaced) {
        state.runtime.controller = undefined;
      }
      throw new Error("Unknown command: set_paused");
    };

    // Let the detached request settle.
    state.emitFor(state.first.id, { kind: "setPaused", paused: true });
    const { promise, resolve } = Promise.withResolvers<void>();
    setImmediate(resolve);
    await promise;

    // Only the reason of the current connection is worth a message.
    expect(state.popups).toEqual(
      isReplaced
        ? []
        : ["Oh My Pi Code: could not pause or resume omp — Unknown command: set_paused"],
    );
    state.interactions.dispose();
  },
);

test("path validation answers from the editor without a connected CLI", async () => {
  // Drop the controller and the runtime route to prove neither is needed.
  const store = new HostStore();
  const state = setup((message) => store.handleMessage(message));
  store.sendIntent = (intent) => state.emitFor(state.first.id, intent);
  state.runtime.controller = undefined;
  state.runtime.handleIntent = async () => {
    throw new Error("the CLI route must not be used");
  };

  expect(await store.validateMentionPaths(["a.ts", "dir", "b.ts"])).toEqual(["a.ts", "b.ts"]);
  expect(state.errors).toEqual([]);
  state.interactions.dispose();
});

test("the file picker answers with referenced paths, or none when cancelled, without the CLI", async () => {
  // Drop the CLI route to prove the picker does not need it.
  const store = new HostStore();
  const state = setup((message) => store.handleMessage(message));
  store.sendIntent = (intent) => state.emitFor(state.first.id, intent);
  state.runtime.handleIntent = async () => {
    throw new Error("the CLI route must not be used");
  };

  state.setPickedFiles(["/workspace/src/a.ts", "/elsewhere/b.md"]);
  expect(await store.pickFiles()).toEqual(["src/a.ts", "/elsewhere/b.md"]);
  state.setPickedFiles(undefined);
  expect(await store.pickFiles()).toEqual([]);
  expect(state.errors).toEqual([]);
  state.interactions.dispose();
});

test("dropped files are saved with the conversation's session, and refused without one", async () => {
  const store = new HostStore();
  const state = setup((message) => store.handleMessage(message));
  store.sendIntent = (intent) => state.emitFor(state.first.id, intent);
  const files = [{ name: "data.csv", data: new TextEncoder().encode("a,b").buffer }];

  // No session file means no place that belongs to the session.
  await expect(store.saveDroppedFiles(files, "s1")).rejects.toThrow("Host request failed.");

  // With a session file the copy lands in that session's artifacts folder.
  const folder = mkdtempSync(join(tmpdir(), "omp-dropped-"));
  try {
    state.runtime.controller = {
      snapshot: () => ({
        sessionState: { sessionId: "s1", sessionFile: join(folder, "s.jsonl") },
      }),
    };

    // A message from a session the conversation already left writes nothing into the new one.
    await expect(store.saveDroppedFiles(files, "left")).rejects.toThrow("Host request failed.");
    expect(existsSync(join(folder, "s"))).toBe(false);

    const [path] = await store.saveDroppedFiles(files, "s1");
    expect(path).toStartWith(join(folder, "s", "dropped-files"));
    expect(readFileSync(path!, "utf8")).toBe("a,b");

    // The webview is untrusted, so content that is not raw bytes is refused.
    await expect(
      store.saveDroppedFiles([{ name: "x", data: "text" }] as never, "s1"),
    ).rejects.toThrow("Host request failed.");
  } finally {
    rmSync(folder, { recursive: true, force: true });
    state.interactions.dispose();
  }
});

test.each([
  ["an editor failure", ["a.ts"], true],
  ["a non-string path", ["a.ts", 7], false],
] as const)("path validation fails immediately on %s", async (_name, paths, editorFails) => {
  const store = new HostStore();
  const state = setup((message) => store.handleMessage(message));
  store.sendIntent = (intent) => state.emitFor(state.first.id, intent);
  state.editor.validateMentionPaths = async (list) => {
    if (editorFails) {
      throw new Error("sensitive adapter data");
    }
    return list;
  };

  // The webview is untrusted, so the malformed element is sent as-is.
  await expect(store.validateMentionPaths(paths as never)).rejects.toBeInstanceOf(Error);
  expect(state.errors).toEqual(["Webview intent failed: validateMentionPaths"]);
  expect(JSON.stringify(state.messages)).not.toContain("sensitive adapter data");
  state.interactions.dispose();
});

test.each(["openFile", "runHostCommand"] as const)(
  "a failed %s is logged without an unhandled rejection",
  async (kind) => {
    // Make both the session route and the command route reject.
    const state = setup();
    const fail = async () => {
      throw new Error("sensitive adapter data");
    };
    state.runtime.handleIntent = fail;
    state.handlers.set("omp.compact", fail);

    // Allow the detached listener and command promise to settle.
    state.emitFor(
      state.first.id,
      kind === "openFile" ? { kind, path: "file.ts" } : { kind, command: "compact" },
    );
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 0);
    await promise;

    // Only the action kind belongs in the diagnostic.
    expect(state.errors).toEqual([`Webview intent failed: ${kind}`]);
    expect(state.messages).toEqual([]);
    state.interactions.dispose();
  },
);

test.each(["__proto__", "constructor", "toString"])(
  "a webview host command named %s runs no command",
  async (command) => {
    // Send a name that only exists on Object.prototype.
    const state = setup();
    state.emitFor(state.first.id, { kind: "runHostCommand", command } as never);
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 0);
    await promise;

    // The request is refused and logged instead of reaching the command API.
    expect(state.errors).toEqual([`Ignored unknown host command: ${command}`]);
    state.interactions.dispose();
  },
);

test("a conversation's intents reach only that conversation and an unknown id is ignored", async () => {
  const state = setup();
  state.emitFor("missing", { kind: "openFile", path: "file.ts" });
  expect(state.received).toEqual([]);
  expect(state.warnings).toHaveLength(1);

  state.emitFor(state.first.id, { kind: "openFile", path: "file.ts" });
  expect(state.received).toEqual([{ kind: "openFile", path: "file.ts" }]);
  state.interactions.dispose();
});

test("a host command from a conversation runs with that conversation's id", async () => {
  const state = setup();
  state.emitFor(state.first.id, { kind: "runHostCommand", command: "compact" });
  await Promise.resolve();
  expect(state.executed).toEqual([{ id: "omp.compact", args: [state.first.id] }]);
  state.interactions.dispose();
});

test("New Session says once why it failed, and stays quiet when its pane closes first", async () => {
  // Two panes share the fake runtime; disposing it drops the connection and fails what is pending.
  const state = setup();
  const second = state.layout.split(state.first.id, "right")!;
  let pending = Promise.withResolvers<void>();
  Object.assign(state.runtime, {
    newSession: () => pending.promise,
    dispose: () => {
      state.runtime.controller = undefined;
      pending.reject(new Error("client disposed"));
    },
  });

  // Closing the pane while its new session is pending ends the command without an error.
  const run = state.handlers.get("omp.newSession")!(state.first.id);
  await state.handlers.get("omp.closePane")!(state.first.id);
  expect(state.registry.get(state.first.id)).toBeUndefined();
  expect(await run).toBeUndefined();

  // A failure while the pane is still open is shown once, not also as a failed intent.
  state.runtime.controller = state.controller("first");
  pending = Promise.withResolvers<void>();
  const handler = state.handlers.get("omp.newSession")!;
  let ran: Promise<void> | void = undefined;
  state.handlers.set("omp.newSession", (...args) => (ran = handler(...args)));
  state.emitFor(second.id, { kind: "runHostCommand", command: "newSession" });
  pending.reject(new Error("refused"));
  await ran;
  expect(state.popups).toEqual(["Oh My Pi Code: could not start a new session — refused"]);
  expect(state.errors).toEqual([]);
  state.interactions.dispose();
});

test("a refused /fork from the composer says why once", async () => {
  // The runtime refuses the fork while a turn runs.
  const state = setup();
  Object.assign(state.runtime, {
    forkSession: async () => {
      throw new Error("Wait for the running turn to finish before forking.");
    },
  });

  // The composer runs the fork as a host command.
  state.emitFor(state.first.id, { kind: "runHostCommand", command: "forkSession" });
  const settled = Promise.withResolvers<void>();
  setTimeout(settled.resolve, 0);
  await settled.promise;

  // One popup names the refusal, and the failure is not also reported as a failed intent.
  expect(state.popups).toEqual([
    "Oh My Pi Code: could not fork the session — Wait for the running turn to finish before forking.",
  ]);
  expect(state.errors).toEqual([]);
  state.interactions.dispose();
});

test("a handoff from a conversation passes only a text focus to the handoff", async () => {
  // Record the focus each handoff receives.
  const state = setup();
  const focuses: unknown[] = [];
  state.runtime.controller = {
    handoff: async (focus?: string) => {
      focuses.push(focus);
    },
  };

  // A text focus reaches the handoff; anything else is dropped at the webview boundary.
  state.emitFor(state.first.id, {
    kind: "runHostCommand",
    command: "handoff",
    focus: "keep the auth notes",
  });
  state.emitFor(state.first.id, { kind: "runHostCommand", command: "handoff", focus: 42 } as never);
  const settled = Promise.withResolvers<void>();
  setTimeout(settled.resolve, 0);
  await settled.promise;
  expect(state.executed).toEqual([
    { id: "omp.handoff", args: [state.first.id, "keep the auth notes"] },
    { id: "omp.handoff", args: [state.first.id] },
  ]);
  expect(focuses).toEqual(["keep the auth notes", undefined]);
  state.interactions.dispose();
});

test("tab intents select and close tabs, and the command opens and starts them", async () => {
  const state = setup();
  await state.handlers.get("omp.newTab")!();
  expect(state.layout.layout.tabs).toHaveLength(2);
  expect(state.starts()).toBe(1);

  // Selecting the first tab focuses its conversation.
  const [firstTab] = state.layout.layout.tabs;
  state.emit({ kind: "selectTab", tabId: firstTab!.id });
  expect(state.registry.focused?.id).toBe(state.first.id);

  // Closing the only remaining tab opens and starts a replacement.
  state.emit({ kind: "closeTab", tabId: state.layout.layout.tabs[1]!.id });
  state.emit({ kind: "closeTab", tabId: firstTab!.id });
  expect(state.layout.layout.tabs).toHaveLength(1);
  expect(state.starts()).toBe(2);
  state.interactions.dispose();
});

test("composer focus requests show the conversation's tab and target its envelope", async () => {
  const state = setup();
  await state.handlers.get("omp.newTab")!();
  await state.handlers.get("omp.focusChatInput")!(state.first.id);
  expect(state.registry.focused?.id).toBe(state.first.id);
  expect(state.messages).toEqual([{ kind: "focusComposer" }]);
  expect(state.messageTargets).toEqual([state.first.id]);
  state.interactions.dispose();
});

test("next and previous tab wrap around the strip", async () => {
  const state = setup();
  await state.handlers.get("omp.newTab")!();
  await state.handlers.get("omp.newTab")!();
  const ids = state.layout.layout.tabs.map((tab) => tab.id);
  const selected = () => state.layout.layout.selectedTabId;
  expect(selected()).toBe(ids[2]!);

  await state.handlers.get("omp.nextTab")!();
  expect(selected()).toBe(ids[0]!);
  await state.handlers.get("omp.previousTab")!();
  expect(selected()).toBe(ids[2]!);
  state.interactions.dispose();
});

test("closing a working tab asks first, and cancelling keeps it", async () => {
  const state = setup();
  await state.handlers.get("omp.newTab")!();
  state.setBusy(true);

  // Cancelling the dialog leaves both tabs.
  await state.handlers.get("omp.closeTab")!();
  expect(state.prompts).toHaveLength(1);
  expect(state.layout.layout.tabs).toHaveLength(2);

  // Confirming closes the selected tab.
  state.setAnswer("close");
  await state.handlers.get("omp.closeTab")!();
  expect(state.prompts).toHaveLength(2);
  expect(state.layout.layout.tabs).toHaveLength(1);

  // An idle tab closes without asking.
  state.setBusy(false);
  await state.handlers.get("omp.closeTab")!();
  expect(state.prompts).toHaveLength(2);
  state.interactions.dispose();
});

test("closing a tab with a paused turn asks first", async () => {
  const state = setup();
  await state.handlers.get("omp.newTab")!();
  state.setBusy(true);
  state.setPaused(true);

  await state.handlers.get("omp.closeTab")!();
  expect(state.prompts).toHaveLength(1);
  expect(state.layout.layout.tabs).toHaveLength(2);
  state.interactions.dispose();
});

test("a translated modal label still drives its stable action", async () => {
  // The host installs the display language's bundle before a modal opens.
  l10n.config({
    contents: {
      Close: "Chiudi",
      "An omp session is still working. Close it anyway?": "Un lavoro è in corso. Chiudere?",
    },
  });
  try {
    const state = setup();
    await state.handlers.get("omp.newTab")!();
    state.setBusy(true);
    state.setAnswer("close");
    await state.handlers.get("omp.closeTab")!();

    // The dialog shows the translated text and offers the action under its translated title.
    expect(state.dialogs[0]?.message).toBe("Un lavoro è in corso. Chiudere?");
    expect(state.dialogs[0]?.items.map((item) => item.title)).toEqual(["Chiudi"]);
    expect(state.layout.layout.tabs).toHaveLength(1);
    state.interactions.dispose();
  } finally {
    l10n.config({ contents: {} });
  }
});

test("a tab that is still connecting closes without asking", async () => {
  const state = setup();
  await state.handlers.get("omp.newTab")!();
  state.setConnection("handshaking");
  await state.handlers.get("omp.closeTab")!();
  expect(state.prompts).toEqual([]);
  expect(state.layout.layout.tabs).toHaveLength(1);
  state.interactions.dispose();
});

test("a session file open in another tab is shown there instead of being switched to", async () => {
  const state = setup();
  await state.handlers.get("omp.newTab")!();
  const second = state.registry.all()[1]!;
  await state.saved.selection(second.id).update("/sessions/a.jsonl");

  state.emitFor(state.first.id, { kind: "switchSession", path: "/sessions/a.jsonl" });
  expect(state.received).toEqual([]);
  expect(state.registry.focused?.id).toBe(second.id);

  // A file no tab holds switches normally.
  state.emitFor(state.first.id, { kind: "switchSession", path: "/sessions/free.jsonl" });
  expect(state.received).toEqual([{ kind: "switchSession", path: "/sessions/free.jsonl" }]);
  state.interactions.dispose();
});

test("opening a session in a new tab starts it last and selected, or shows its tab", async () => {
  const state = setup();
  state.emitFor(state.first.id, { kind: "openSessionInNewTab", path: "/sessions/b.jsonl" });
  const opened = state.registry.all()[1]!;
  expect(state.layout.layout.tabs.map((tab) => tab.focusedConversationId)).toEqual([
    state.first.id,
    opened.id,
  ]);
  expect(state.registry.focused?.id).toBe(opened.id);
  expect(state.saved.selection(opened.id).get()).toBe("/sessions/b.jsonl");
  expect(state.starts()).toBe(1);

  // The same session again selects its tab without a third one.
  state.layout.select(state.layout.layout.tabs[0]!.id);
  state.emitFor(state.first.id, { kind: "openSessionInNewTab", path: "/sessions/b.jsonl" });
  expect(state.layout.layout.tabs).toHaveLength(2);
  expect(state.registry.focused?.id).toBe(opened.id);
  expect(state.starts()).toBe(1);
  state.interactions.dispose();
});

test("a session file stays taken while a switch to it is still running", async () => {
  const state = setup();
  await state.handlers.get("omp.newTab")!();
  const second = state.registry.all()[1]!;

  // The first tab's switch has not landed, so no saved entry names the file yet.
  const landed = Promise.withResolvers<void>();
  state.runtime.handleIntent = () => landed.promise;
  state.emitFor(state.first.id, { kind: "switchSession", path: "/sessions/x.jsonl" });
  state.emitFor(second.id, { kind: "openSessionInNewTab", path: "/sessions/x.jsonl" });
  expect(state.layout.layout.tabs).toHaveLength(2);
  expect(state.registry.focused?.id).toBe(state.first.id);

  // Once the switch settles the claim is released.
  landed.resolve();
  await landed.promise;
  await Promise.resolve();
  state.emitFor(second.id, { kind: "openSessionInNewTab", path: "/sessions/x.jsonl" });
  expect(state.layout.layout.tabs).toHaveLength(3);
  state.interactions.dispose();
});

test("split commands start a fresh pane and navigation targets its conversation", async () => {
  // Split the focused pane, then move back without creating another tab.
  const state = setup();
  await state.handlers.get("omp.splitRight")!();
  const second = state.registry.focused!.id;
  expect(second).not.toBe(state.first.id);
  expect(state.layout.layout.tabs).toHaveLength(1);
  expect(state.starts()).toBe(1);

  // Directional navigation and explicit header commands use their own pane.
  await state.handlers.get("omp.focusPaneLeft")!();
  expect(state.registry.focused?.id).toBe(state.first.id);
  await state.handlers.get("omp.closePane")!(second);
  expect(state.registry.get(second)).toBeUndefined();
  expect(state.registry.focused?.id).toBe(state.first.id);
  state.interactions.dispose();
});

test("pane close cancellation preserves every conversation and tab close asks once", async () => {
  // Both panes are busy, so closing either scope requires consent.
  const state = setup();
  await state.handlers.get("omp.splitDown")!();
  const second = state.registry.focused!.id;
  state.setBusy(true);
  await state.handlers.get("omp.closePane")!();
  expect(state.registry.get(second)).toBeDefined();
  expect(state.prompts).toHaveLength(1);

  // A tab confirmation covers all panes and replaces the final tab.
  state.setAnswer("close");
  await state.handlers.get("omp.closeTab")!();
  expect(state.prompts).toHaveLength(2);
  expect(state.registry.get(second)).toBeUndefined();
  expect(state.registry.get(state.first.id)).toBeUndefined();
  expect(state.registry.all()).toHaveLength(1);
  state.interactions.dispose();
});

test("pane focus ignores stale input blur from another conversation", () => {
  // Focus the new pane and report its active composer.
  const state = setup();
  const second = state.layout.split(state.first.id, "right")!;
  state.emitFor(second.id, { kind: "focusPane" });
  state.emitFor(second.id, { kind: "setChatInputFocus", focused: true });
  state.executed.length = 0;

  // A delayed blur from the old pane cannot disable the new composer's shortcuts.
  state.emitFor(state.first.id, { kind: "setChatInputFocus", focused: false });
  expect(state.executed).toEqual([]);
  expect(state.registry.focused?.id).toBe(second.id);
  state.interactions.dispose();
});

test("closing the pane that holds the message box clears the shortcut context", async () => {
  // The new pane's message box has focus.
  const state = setup();
  const second = state.layout.split(state.first.id, "right")!;
  state.emitFor(second.id, { kind: "setChatInputFocus", focused: true });
  state.executed.length = 0;

  // Its blur arrives after the host has already disposed the closed conversation.
  await state.handlers.get("omp.closePane")!(second.id);
  state.emitFor(second.id, { kind: "setChatInputFocus", focused: false });
  expect(state.executed).toEqual([{ id: "setContext", args: ["omp.chatInputFocus", false] }]);
  state.interactions.dispose();
});

test("deleting a session refuses an open one, waits for confirmation, and always answers", async () => {
  // Four sessions side by side: the current one, one open in another pane, and two others.
  const dir = mkdtempSync(join(tmpdir(), "omp-delete-session-test-"));
  const file = (name: string) => {
    const path = join(dir, `${name}.jsonl`);
    writeFileSync(path, `{"type":"title","title":"${name}"}\n{"type":"session","id":"${name}"}\n`);
    return path;
  };
  const [current, open, kept, doomed] = ["current", "open", "kept", "doomed"].map(file);
  mkdirSync(join(dir, "doomed"));
  // Each request settles when the host answers it, with a list or a failure.
  let answered = Promise.withResolvers<void>();
  const state = setup((message) => {
    if (message.kind === "requestFailed") {
      answered.resolve();
    }
  });
  state.runtime.controller = { snapshot: () => ({ sessionState: { sessionFile: current } }) };
  state.runtime.handleIntent = async (intent: ConversationIntent) => {
    state.received.push(intent);
    answered.resolve();
  };
  state.saved.seed("other-pane", open!);
  const ask = async (requestId: string, path: string) => {
    answered = Promise.withResolvers<void>();
    state.emitFor(state.first.id, { kind: "deleteSession", requestId, path });
    await answered.promise;
  };

  // A session open in a pane is refused without asking, and the picker still gets its list.
  await ask("r1", open!);
  expect(state.prompts).toEqual([
    'The session "open" is open in a tab. Close it before deleting it.',
  ]);
  expect(existsSync(open!)).toBe(true);

  // The same file under another spelling of its path is refused the same way.
  await ask("r1b", `${dir}/./open.jsonl`);
  expect(state.prompts).toHaveLength(2);
  expect(existsSync(open!)).toBe(true);

  // Cancelling the confirmation keeps the session.
  await ask("r2", kept!);
  expect(state.prompts.at(-1)).toBe('Delete the session "kept"?');
  expect(existsSync(kept!)).toBe(true);

  // A pane that opens the session while the dialog is up keeps it too.
  state.setAnswer(() => {
    state.saved.seed("late-pane", kept!);
    return "delete";
  });
  await ask("r2b", kept!);
  expect(existsSync(kept!)).toBe(true);

  // Confirming removes the session with its artifacts and answers with the new list.
  state.setAnswer("delete");
  await ask("r3", doomed!);
  expect(existsSync(doomed!) || existsSync(join(dir, "doomed"))).toBe(false);
  expect(state.received).toEqual(
    ["r1", "r1b", "r2", "r2b", "r3"].map((requestId) => ({ kind: "requestSessions", requestId })),
  );

  // A path outside the session folder fails the request and is reported, never deleted.
  await ask("r4", "/etc/hosts");
  expect(state.popups).toHaveLength(1);
  expect(state.messages.at(-1)).toEqual({ kind: "requestFailed", requestId: "r4" });
  expect(state.received).toHaveLength(5);

  // A connection lost while the dialog is up cannot send the list, so the request fails.
  state.setAnswer(() => {
    state.runtime.controller = undefined;
    return undefined;
  });
  await ask("r5", kept!);
  expect(state.messages.at(-1)).toEqual({ kind: "requestFailed", requestId: "r5" });
  expect(state.received).toHaveLength(5);
  state.interactions.dispose();
  rmSync(dir, { recursive: true, force: true });
});

test("/delete confirms, starts a new session, then deletes only the old one", async () => {
  // The conversation's session moves from old to fresh when a new session starts.
  const dir = mkdtempSync(join(tmpdir(), "omp-delete-current-test-"));
  const old = join(dir, "old.jsonl");
  const fresh = join(dir, "fresh.jsonl");
  for (const path of [old, fresh]) {
    writeFileSync(path, '{"type":"title","title":"Old"}\n{"type":"session","id":"s"}\n');
  }
  const state = setup();
  let sessionFile = old;
  state.runtime.controller = { snapshot: () => ({ sessionState: { sessionFile } }) };
  Object.assign(state.runtime, {
    newSession: async () => {
      sessionFile = fresh;
      await state.saved.selection(state.first.id).update(fresh);
    },
  });
  await state.saved.selection(state.first.id).update(old);

  // Cancelling changes nothing.
  await state.handlers.get("omp.deleteSession")!(state.first.id);
  expect(state.prompts).toEqual(['Delete the session "Old" and start a new one?']);
  expect(sessionFile).toBe(old);

  // Confirming moves to the new session and removes the old file only.
  state.setAnswer("delete");
  await state.handlers.get("omp.deleteSession")!(state.first.id);
  expect([existsSync(old), existsSync(fresh), sessionFile]).toEqual([false, true, fresh]);
  expect(state.popups).toEqual([]);
  state.interactions.dispose();
  rmSync(dir, { recursive: true, force: true });
});

test("opening, snoozing and dismissing the star card notify the reminder without touching settings", async () => {
  const state = setup();
  state.emitFor(state.first.id, { kind: "openStarPage" });
  state.emitFor(state.first.id, { kind: "snoozeStarCard" });
  state.emitFor(state.first.id, { kind: "dismissStarCard" });
  await Promise.resolve();
  expect(state.starOpens()).toBe(1);
  expect(state.starSnoozes()).toBe(1);
  expect(state.starDismissals()).toBe(1);
  expect(state.settingWrites).toEqual([]);
  state.interactions.dispose();
});

test("dismissing tips turns the tips setting off", async () => {
  const state = setup();
  state.emitFor(state.first.id, { kind: "dismissTips" });
  await Promise.resolve();
  expect(state.settingWrites).toEqual([{ name: "tipsEnabled", value: false }]);
  state.interactions.dispose();
});
