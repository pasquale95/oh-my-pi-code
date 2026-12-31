// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as l10n from "@vscode/l10n";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { useRef, useState } from "react";
import { draftOf, typeDraft } from "../../../../test/message-input";
import type { RpcAvailableSlashCommand } from "../../../protocol/omp";
import { configureWebviewL10n } from "../../l10n";
import { HostStore } from "../../state/store";
import { CompletionPalette } from "../CompletionPalette/CompletionPalette";
import { MessageInput } from "../MessageInput/MessageInput";
import type { MessageInputHandle } from "../helpers/message-editor";
import { useCompletionPalette } from "./use-completion-palette";

// Under reduced motion a closed palette leaves at once, so no outgoing copy shows its old rows.
const { matchMedia } = window;
beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    ...matchMedia(query),
    matches: query.includes("reduce"),
    addEventListener() {},
    removeEventListener() {},
  })) as typeof matchMedia;
});
afterAll(() => {
  window.matchMedia = matchMedia;
});

function fakeStore(
  overrides: Partial<{
    requestMentions: () => {
      catalog: Promise<{ paths: string[]; maxResults: number }>;
      cancel: () => void;
    };
    requestModels: () => Promise<unknown[]>;
    requestIssues: (onUpdate: (catalog: unknown) => void) => Promise<unknown>;
    workspaceFolders: readonly string[];
    snapshot: () => {
      workingFolder?: string;
      workspaceFolders?: string[];
      activeFile?: string;
      sessionState?: unknown;
    };
  }> = {},
) {
  const workspaceFolders = overrides.workspaceFolders ?? ["/workspace"];
  const sentIntents: unknown[] = [];
  return {
    sentIntents,
    sendIntent: (intent: { kind: string }) => {
      if (intent.kind !== "setChatInputFocus") {
        sentIntents.push(intent);
      }
    },
    // The palette reads workspace roots through the host snapshot hook.
    getSnapshot: () => ({
      workingFolder: "/workspace",
      workspaceFolders,
      ...overrides.snapshot?.(),
    }),
    subscribe: () => () => {},
    onFocusComposer: () => () => {},
    validateMentionPaths: async () => [],
    requestMentions:
      overrides.requestMentions ??
      (() => ({ catalog: Promise.resolve({ paths: [], maxResults: 20 }), cancel: () => {} })),
    requestModels: overrides.requestModels ?? (async () => []),
    requestIssues: (onUpdate: (catalog: unknown) => void) => ({
      catalog: (overrides.requestIssues ?? (async () => ({ repo: "", issues: [] })))(onUpdate),
      cancel: () => {},
    }),
  };
}

function CompletionPaletteHarness({
  store,
  availableCommands = [],
}: {
  store: HostStore;
  availableCommands?: readonly RpcAvailableSlashCommand[];
}) {
  const [text, setText] = useState("");
  const inputRef = useRef<MessageInputHandle>(null);
  const palette = useCompletionPalette(store, availableCommands, text, setText, inputRef);

  return (
    <>
      <CompletionPalette palette={palette} />
      <MessageInput
        text={text}
        inputRef={inputRef}
        store={store}
        onChange={palette.applyText}
        onKeyDown={palette.onPaletteKeyDown}
        onPaste={() => {}}
      />
    </>
  );
}

/** Replaces the draft with each value in turn, letting its requests settle in between. */
async function type(textarea: HTMLElement, ...values: string[]): Promise<void> {
  for (const value of values) {
    await act(async () => {
      typeDraft(textarea, value);
    });
  }
}

describe("useCompletionPalette", () => {
  test("filters slash commands and shows their descriptions", () => {
    const store = fakeStore();
    render(
      <CompletionPaletteHarness
        store={store as never}
        availableCommands={[
          { name: "context", source: "builtin" },
          { name: "compact", source: "builtin", description: "Summarize and clear context" },
          { name: "cost", source: "builtin" },
        ]}
      />,
    );

    typeDraft(screen.getByRole("textbox"), "/comp");

    expect(screen.getByText("compact")).toBeTruthy();
    expect(screen.getByText("Summarize and clear context")).toBeTruthy();
    expect(screen.queryByText("context")).toBeNull();
    expect(screen.queryByText("cost")).toBeNull();
  });

  test("slash search finds a term anywhere in a command name", () => {
    const store = fakeStore();
    render(
      <CompletionPaletteHarness
        store={store as never}
        availableCommands={[
          { name: "skill:brainstorming", source: "skill" },
          { name: "skill:caveman", source: "skill" },
        ]}
      />,
    );

    typeDraft(screen.getByRole("textbox"), "/caveman");

    expect(screen.getByText("skill:caveman")).toBeTruthy();
    expect(screen.queryByText("skill:brainstorming")).toBeNull();
  });

  test("slash rows carry an icon distinguishing skills from builtins", () => {
    const store = fakeStore();
    render(
      <CompletionPaletteHarness
        store={store as never}
        availableCommands={[
          { name: "compact", source: "builtin" },
          { name: "review", source: "skill" },
        ]}
      />,
    );

    typeDraft(screen.getByRole("textbox"), "/");

    const rows = screen.getAllByRole("option");
    expect(rows[0]?.querySelector('.codicon-terminal[data-kind="command"]')).toBeTruthy();
    expect(rows[1]?.querySelector('.codicon-zap[data-kind="skill"]')).toBeTruthy();
  });

  test("category icons filter the commands for one search, and only matching ones show", () => {
    const store = fakeStore();
    render(
      <CompletionPaletteHarness
        store={store as never}
        availableCommands={[
          { name: "compact", source: "builtin" },
          { name: "skill:review", source: "skill" },
          { name: "deploy", source: "extension" },
        ]}
      />,
    );
    const textarea = screen.getByRole("textbox");
    const names = () => screen.queryAllByRole("option").map((row) => row.textContent);
    const icon = (name: string) => screen.getByRole("button", { name: `Show ${name}` });

    // Icons add up, and a second click turns one off.
    typeDraft(textarea, "/");
    fireEvent.click(icon("Skills"));
    expect(names()).toEqual(["skill:review"]);
    fireEvent.click(icon("Extensions"));
    expect(names()).toEqual(["skill:review", "deploy"]);
    fireEvent.click(icon("Skills"));
    expect(names()).toEqual(["deploy"]);

    // An icon without a match hides, and its choice waits until it is back.
    const icons = () =>
      [...screen.getByRole("group").querySelectorAll("button")].map((button) => button.title);
    typeDraft(textarea, "/comp");
    expect(icons()).toEqual(["Show Oh My Pi commands"]);
    expect(names()).toEqual(["compact"]);
    typeDraft(textarea, "/e");
    expect(icons()).toEqual(["Show Skills", "Show Extensions"]);
    expect(names()).toEqual(["deploy"]);

    // The next search starts with the whole list.
    typeDraft(textarea, "closed");
    typeDraft(textarea, "/");
    expect(names()).toHaveLength(3);
  });

  test("provider icons filter the models, and a collapsed provider keeps the list open", async () => {
    const model = (id: string, provider: string) => ({
      id,
      name: id,
      provider,
      contextWindow: null,
      reasoning: false,
      cost: { input: 0, output: 0 },
    });
    const store = fakeStore({
      requestModels: async () => [model("one", "anthropic"), model("two", "custom")],
    });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");
    await type(textarea, "$");

    // A provider without a mark shows its first letter.
    const custom = screen.getByRole("button", { name: "Show custom models" });
    expect(custom.textContent).toBe("c");
    fireEvent.click(custom);
    expect(screen.getAllByRole("option").map((row) => row.textContent)).toEqual(["two"]);

    // Without any visible row, the header is still there to expand the group again.
    fireEvent.click(screen.getByRole("button", { name: "custom" }));
    expect(screen.queryByRole("option")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "custom" }));
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(store.sentIntents).toEqual([{ kind: "setModel", provider: "custom", modelId: "two" }]);
  });

  describe("model presets in the $ list", () => {
    const model = (id: string) => ({
      id,
      name: id,
      provider: "custom",
      contextWindow: null,
      reasoning: false,
      cost: { input: 0, output: 0 },
    });
    const sessionState = {
      model: model("two"),
      modelPresets: { names: ["cloud", "one-team"], active: "one-team" },
    };
    const names = () => screen.queryAllByRole("option").map((row) => row.textContent);
    const highlighted = () => screen.queryByRole("option", { selected: true })?.textContent;

    /** Renders the message box with two presets and two models, and types into it. */
    const open = async (text: string, requestModels?: () => Promise<unknown[]>) => {
      const store = fakeStore({
        requestModels: requestModels ?? (async () => [model("one"), model("two")]),
        snapshot: () => ({ sessionState }),
      });
      render(<CompletionPaletteHarness store={store as never} />);
      const textarea = screen.getByRole("textbox");
      await type(textarea, text);

      return { store, textarea };
    };

    test("lists them first, marks the active one and still opens on the current model", async () => {
      const { store, textarea } = await open("$");
      expect(names()).toEqual(["cloud", "one-team", "one", "two"]);
      const checked = screen.getAllByRole("option", { checked: true });
      expect(checked.map((row) => row.textContent)).toEqual(["one-team"]);
      expect(highlighted()).toBe("two");

      // Three rows up is the first preset; picking it leaves nothing in the message box.
      for (let step = 0; step < 3; step += 1) {
        fireEvent.keyDown(textarea, { key: "ArrowUp" });
      }
      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(store.sentIntents).toEqual([{ kind: "setModelPreset", preset: "cloud" }]);
      expect(draftOf(textarea)).toBe("");
    });

    test("their icon shows only them, starting on the active one", async () => {
      const { store, textarea } = await open("$");
      fireEvent.click(screen.getByRole("button", { name: "Show Model presets" }));
      expect(names()).toEqual(["cloud", "one-team"]);
      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(store.sentIntents).toEqual([{ kind: "setModelPreset", preset: "one-team" }]);
    });

    test("Enter on the slider does not switch to a highlighted preset", async () => {
      const { store } = await open("$");
      fireEvent.click(screen.getByRole("button", { name: "Show Model presets" }));
      expect(highlighted()).toBe("one-team");
      fireEvent.keyDown(screen.getByRole("slider"), { key: "Enter" });
      expect(store.sentIntents).toEqual([]);
    });

    test("a search starts on a preset only when no model matches", async () => {
      const { store, textarea } = await open("$one");
      expect(names()).toEqual(["one-team", "one"]);
      expect(highlighted()).toBe("one");
      await type(textarea, "$cloud");
      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(store.sentIntents).toEqual([{ kind: "setModelPreset", preset: "cloud" }]);
    });

    test("collapsing the models does not move the highlight to a preset", async () => {
      const { store, textarea } = await open("$");
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      fireEvent.click(screen.getByRole("button", { name: "custom" }));
      expect(names()).toEqual(["cloud", "one-team"]);
      expect(highlighted()).toBeUndefined();
      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(store.sentIntents).toEqual([]);

      // From no highlighted row, up goes to the last one.
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(highlighted()).toBe("one-team");
    });

    test("Enter picks no preset while the models load or after they fail", async () => {
      const loading = await open("$", () => new Promise(() => {}));
      fireEvent.keyDown(loading.textarea, { key: "Enter" });
      expect(loading.store.sentIntents).toEqual([]);
      cleanup();

      const failed = await open("$", () => Promise.reject(new Error("offline")));
      expect(screen.getByText("Couldn’t load models.")).toBeTruthy();
      fireEvent.keyDown(failed.textarea, { key: "Enter" });
      expect(failed.store.sentIntents).toEqual([]);
    });
  });

  test("the $ list opens on the current model and sets thinking levels like the picker", async () => {
    const levels = ["off", "auto", "low", "high"];
    const model = (id: string) => ({
      id,
      name: id,
      provider: "p",
      contextWindow: null,
      reasoning: true,
      cost: { input: 0, output: 0 },
      thinkingLevels: levels,
    });
    const sessionState = { model: model("beta"), thinkingLevels: levels, thinkingLevel: "low" };
    const store = fakeStore({
      requestModels: async () => [model("alpha"), model("beta")],
      snapshot: () => ({ sessionState }),
    });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");
    const highlighted = () => screen.getByRole("option", { selected: true }).textContent;
    const level = () =>
      screen.getByRole("slider", { name: "Thinking level" }).getAttribute("aria-valuetext");

    // The current model's level changes at once, and picking that model sends nothing more.
    await type(textarea, "$");
    expect([highlighted(), level()]).toEqual(["beta", "Low"]);
    fireEvent.keyDown(textarea, { key: "ArrowRight" });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(draftOf(textarea)).toBe("");
    expect(store.sentIntents).toEqual([{ kind: "setThinkingLevel", level: "high" }]);

    // A level chosen for another model is dropped when the list closes without picking it.
    store.sentIntents.length = 0;
    await type(textarea, "$");
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    fireEvent.keyDown(textarea, { key: "ArrowRight" });
    expect([highlighted(), level()]).toEqual(["alpha", "High"]);
    fireEvent.keyDown(textarea, { key: "Escape" });
    await type(textarea, "", "$");
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect([highlighted(), level()]).toEqual(["alpha", "Low"]);

    // Picked, the model and its level go out together.
    fireEvent.keyDown(textarea, { key: "ArrowRight" });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([
      { kind: "setModel", provider: "p", modelId: "alpha", thinkingLevel: "high" },
    ]);

    // With search text the arrows belong to the text.
    store.sentIntents.length = 0;
    await type(textarea, "$beta");
    fireEvent.keyDown(textarea, { key: "ArrowRight" });
    expect(store.sentIntents).toEqual([]);

    // Escape on the slider closes the list and returns to the message box.
    fireEvent.keyDown(screen.getByRole("slider"), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(textarea);
  });

  test("the $ list names the roles a model holds", async () => {
    const store = fakeStore({
      requestModels: async () => [
        {
          id: "one",
          name: "One",
          provider: "anthropic",
          contextWindow: null,
          reasoning: false,
          cost: { input: 0, output: 0 },
          roles: [{ role: "slow", label: "slow", auto: true }],
        },
      ],
    });
    render(<CompletionPaletteHarness store={store as never} />);
    await type(screen.getByRole("textbox"), "$");

    const chip = screen.getByRole("option").querySelector<HTMLElement>(".omp-role-chip");
    expect([chip?.textContent, chip?.dataset.auto]).toEqual(["slow", "true"]);
  });

  test("a slash after other text lists skills with their icon beside them", async () => {
    render(
      <CompletionPaletteHarness
        store={fakeStore() as never}
        availableCommands={[
          { name: "compact", source: "builtin" },
          { name: "skill:review", source: "skill" },
        ]}
      />,
    );
    await type(screen.getByRole("textbox"), "please /");

    expect(screen.getAllByRole("option")).toHaveLength(1);
    const rail = screen.getByRole("group", { name: "Filter by category" });
    expect([...rail.querySelectorAll("button")].map((icon) => icon.title)).toEqual(["Show Skills"]);
  });

  test("collapses a slash group and selects only visible commands", () => {
    const store = fakeStore();
    render(
      <CompletionPaletteHarness
        store={store as never}
        availableCommands={[
          { name: "compact", source: "builtin" },
          { name: "skill:review", source: "skill" },
          { name: "deploy", source: "extension" },
        ]}
      />,
    );

    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "/");
    const skills = screen.getByRole("button", { name: "Skills" });
    fireEvent.click(skills);
    expect(skills.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("skill:review")).toBeNull();
    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(draftOf(textarea)).toBe("/deploy");
  });

  test("picking a slash command replaces its trigger and closes the palette", () => {
    const store = fakeStore();
    render(
      <CompletionPaletteHarness
        store={store as never}
        availableCommands={[{ name: "compact", source: "builtin" }]}
      />,
    );

    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "/comp");
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(draftOf(textarea)).toBe("/compact");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  test("loads a mention catalog once and filters its complete result locally", async () => {
    const store = new HostStore();
    const requests: { kind: string; requestId: string }[] = [];
    store.sendIntent = (intent) => {
      if (intent.kind === "requestMentions") {
        requests.push(intent);
      }
    };
    render(<CompletionPaletteHarness store={store} />);
    const textarea = screen.getByRole("textbox");

    await act(async () => {
      typeDraft(textarea, "@");
    });
    await act(async () => {
      store.handleMessage({
        kind: "mentionResults",
        requestId: requests[0]!.requestId,
        paths: ["other.ts", "src/App.tsx"],
        maxResults: 1,
      });
    });
    await act(async () => {
      typeDraft(textarea, "@apts");
    });

    expect(screen.getByText("src/")).toBeTruthy();
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(draftOf(textarea)).toBe("@src/App.tsx ");
    expect(requests).toHaveLength(1);
  });

  test("labels same-named files by workspace root and inserts the exact path", async () => {
    const store = fakeStore({
      workspaceFolders: ["/repo-a", "/repo-b"],
      requestMentions: () => ({
        catalog: Promise.resolve({
          paths: ["/repo-a/src/config.ts", "/repo-b/src/config.ts"],
          maxResults: 20,
        }),
        cancel: () => {},
      }),
    });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");

    await act(async () => {
      typeDraft(textarea, "@config");
    });

    expect(screen.getAllByText("config.ts")).toHaveLength(2);
    expect(screen.getByText("repo-a/src/")).toBeTruthy();
    expect(screen.getByText("repo-b/src/")).toBeTruthy();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(draftOf(textarea)).toBe("@/repo-a/src/config.ts ");
  });

  test("quotes a mention path containing spaces so its full path stays one token", async () => {
    // Provide a multi-root catalog entry whose parent directory contains spaces.
    const store = fakeStore({
      workspaceFolders: ["/Users/First Last/repo-a", "/Users/First Last/repo-b"],
      requestMentions: () => ({
        catalog: Promise.resolve({
          paths: ["/Users/First Last/repo-b/src/config.ts"],
          maxResults: 20,
        }),
        cancel: () => {},
      }),
    });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");

    // Pick the entry from the @ palette.
    await act(async () => {
      typeDraft(textarea, "@config");
    });
    fireEvent.keyDown(textarea, { key: "Enter" });

    // The inserted mention is quoted so the space does not split the path.
    expect(draftOf(textarea)).toBe('@"/Users/First Last/repo-b/src/config.ts" ');
  });
  test("cancels a mention catalog when the palette closes", async () => {
    const store = new HostStore();
    const intents: { kind: string; requestId: string }[] = [];
    store.sendIntent = (intent) => {
      if (intent.kind === "requestMentions" || intent.kind === "cancelMentionRequest") {
        intents.push(intent);
      }
    };
    render(<CompletionPaletteHarness store={store} />);
    const textarea = screen.getByRole("textbox");

    await act(async () => {
      typeDraft(textarea, "@");
      typeDraft(textarea, "closed");
    });

    expect(intents).toEqual([
      { kind: "requestMentions", requestId: intents[0]!.requestId },
      { kind: "cancelMentionRequest", requestId: intents[0]!.requestId },
    ]);
  });

  test("ignores a stale catalog after closing and reopening the palette", async () => {
    const store = new HostStore();
    const requests: { kind: string; requestId: string }[] = [];
    store.sendIntent = (intent) => {
      if (intent.kind === "requestMentions") {
        requests.push(intent);
      }
    };
    render(<CompletionPaletteHarness store={store} />);
    const textarea = screen.getByRole("textbox");

    await act(async () => {
      typeDraft(textarea, "@");
    });
    const firstRequestId = requests[0]!.requestId;
    await act(async () => {
      typeDraft(textarea, "closed");
    });
    await act(async () => {
      typeDraft(textarea, "@");
    });
    await act(async () => {
      store.handleMessage({
        kind: "mentionResults",
        requestId: firstRequestId,
        paths: ["old.ts"],
        maxResults: 10,
      });
    });
    await act(async () => {
      store.handleMessage({
        kind: "mentionResults",
        requestId: requests[1]!.requestId,
        paths: ["fresh.ts"],
        maxResults: 10,
      });
    });

    expect(screen.queryByText("old.ts")).toBeNull();
    expect(screen.getByText("fresh.ts")).toBeTruthy();
  });

  test("selects the best matching model without sending selector text", async () => {
    const store = fakeStore({
      requestModels: async () => [
        {
          id: "gpt-5.3-preview",
          name: "GPT-5.3 Preview",
          provider: "openai",
          contextWindow: null,
          reasoning: false,
          cost: { input: 0, output: 0 },
        },
        {
          id: "gpt-5.3",
          name: "GPT-5.3",
          provider: "openai",
          contextWindow: null,
          reasoning: false,
          cost: { input: 0, output: 0 },
        },
        {
          id: "claude-sonnet-5",
          name: "Claude Sonnet 5",
          provider: "anthropic",
          contextWindow: null,
          reasoning: false,
          cost: { input: 0, output: 0 },
        },
      ],
    });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");

    await act(async () => {
      typeDraft(textarea, "$gpt-5.3");
    });
    expect(screen.getByText("GPT-5.3")).toBeTruthy();
    expect(screen.queryByText("Claude Sonnet 5")).toBeNull();
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(draftOf(textarea)).toBe("");
    expect(store.sentIntents).toEqual([
      { kind: "setModel", provider: "openai", modelId: "gpt-5.3" },
    ]);
  });

  test("arrow keys pick between providers that share a model ID", async () => {
    const model = (provider: string) => ({
      id: "shared",
      name: `Shared ${provider}`,
      provider,
      contextWindow: null,
      reasoning: false,
      cost: { input: 0, output: 0 },
    });
    const store = fakeStore({ requestModels: async () => [model("alpha"), model("beta")] });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");

    await act(async () => {
      typeDraft(textarea, "$shared");
    });
    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(store.sentIntents).toEqual([{ kind: "setModel", provider: "beta", modelId: "shared" }]);
  });

  test("groups issues and pull requests, filters them and inserts an address omp reads", async () => {
    const store = fakeStore({
      requestIssues: async () => ({
        repo: "owner/repo",
        issues: [
          { number: 83, title: "Add # palette", isPullRequest: false, isDraft: false },
          { number: 90, title: "Fix approvals", isPullRequest: true, isDraft: false },
        ],
      }),
    });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");

    await act(async () => {
      typeDraft(textarea, "see #appro");
    });
    expect(screen.getByRole("button", { name: "Pull requests" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Issues" })).toBeNull();
    expect(screen.getByText("Fix approvals")).toBeTruthy();
    expect(screen.queryByText("Add # palette")).toBeNull();
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(draftOf(textarea)).toBe("see pr://owner/repo/90 ");
  });

  test("lists pull requests before issues and greys out drafts", async () => {
    const store = fakeStore({
      requestIssues: async () => ({
        repo: "owner/repo",
        issues: [
          { number: 83, title: "Add # palette", isPullRequest: false, isDraft: false },
          { number: 90, title: "Fix approvals", isPullRequest: true, isDraft: false },
          { number: 91, title: "Try layout", isPullRequest: true, isDraft: true },
        ],
      }),
    });
    render(<CompletionPaletteHarness store={store as never} />);

    await act(async () => {
      typeDraft(screen.getByRole("textbox"), "#");
    });

    const headers = screen.getAllByRole("button", { expanded: true });
    expect(headers.map((button) => button.textContent)).toEqual(["Pull requests", "Issues"]);
    const draft = screen.getByText("Try layout").closest("[role=option]");
    expect(draft?.getAttribute("data-open")).toBe("false");
    expect(draft?.querySelector(".codicon-git-pull-request-draft")).toBeTruthy();
  });

  test("kind icons filter the issue list, start again from its first row and survive a later page", async () => {
    const entry = (number: number, isPullRequest: boolean) => ({
      number,
      title: `Entry ${number}`,
      isPullRequest,
      isDraft: false,
    });
    let addPage: (catalog: unknown) => void = () => {};
    const store = fakeStore({
      requestIssues: async (onUpdate) => {
        addPage = onUpdate;

        return { repo: "owner/repo", issues: [entry(9, true), entry(8, false), entry(7, false)] };
      },
    });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");
    const numbers = () =>
      screen.queryAllByRole("option").map((row) => /#\d+/.exec(row.textContent!)?.[0]);
    const icon = (name: string) => screen.getByRole("button", { name: `Show ${name}` });

    // Move to the last row, then filter: the selection goes back to the first one.
    await type(textarea, "#");
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    fireEvent.click(icon("Issues"));
    expect(numbers()).toEqual(["#8", "#7"]);
    expect(screen.getAllByRole("option")[0]?.getAttribute("aria-selected")).toBe("true");

    // A later page is filtered too.
    act(() => {
      addPage({ repo: "owner/repo", issues: [entry(9, true), entry(8, false), entry(6, true)] });
    });
    expect(numbers()).toEqual(["#8"]);

    // Only the pull request matches now, so the icon for issues hides and stops filtering.
    await type(textarea, "#9");
    expect(screen.queryByRole("button", { name: "Show Issues" })).toBeNull();
    expect(numbers()).toEqual(["#9"]);
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(draftOf(textarea)).toBe("pr://owner/repo/9 ");
  });

  test("a filter stops counting when fresh issues drop its kind, and counts again when it is back", async () => {
    const pull = { number: 9, title: "Pull", isPullRequest: true, isDraft: false };
    const issue = { number: 8, title: "Issue", isPullRequest: false, isDraft: false };
    const fresh = Promise.withResolvers<unknown>();
    const answers: Promise<unknown>[] = [
      Promise.resolve({ repo: "owner/repo", issues: [pull, issue] }),
      fresh.promise,
    ];
    let addPage: (catalog: unknown) => void = () => {};
    const store = fakeStore({
      requestIssues: async (onUpdate) => {
        addPage = onUpdate;

        return answers.shift();
      },
    });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");
    const rows = () => screen.queryAllByRole("option").map((row) => row.textContent);

    // Filter the last list while the fresh one loads.
    await type(textarea, "#", "closed", "#");
    fireEvent.click(screen.getByRole("button", { name: "Show Pull requests" }));
    expect(rows()).toEqual(["Pull#9"]);

    // The fresh first page has no pull request: its icon is gone, so nothing is filtered.
    await act(async () => {
      fresh.resolve({ repo: "owner/repo", issues: [issue] });
    });
    expect(screen.queryByRole("button", { name: "Show Pull requests" })).toBeNull();
    expect(rows()).toEqual(["Issue#8"]);

    // A later page brings the kind back, together with its icon and the user's choice.
    act(() => {
      addPage({ repo: "owner/repo", issues: [issue, pull] });
    });
    expect(rows()).toEqual(["Pull#9"]);
    const icon = screen.getByRole("button", { name: "Show Pull requests" });
    expect(icon.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(icon);
    expect(rows()).toEqual(["Pull#9", "Issue#8"]);

    // Enter picks from the visible rows.
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(draftOf(textarea)).toBe("pr://owner/repo/9 ");
  });

  test("wrapping back to the first row also reveals its group header", async () => {
    const store = fakeStore({
      requestIssues: async () => ({
        repo: "owner/repo",
        issues: [
          { number: 90, title: "Fix approvals", isPullRequest: true, isDraft: false },
          { number: 83, title: "Add # palette", isPullRequest: false, isDraft: false },
        ],
      }),
    });
    // Record which elements get scrolled into view.
    const scrolled: Element[] = [];
    const proto = Element.prototype as unknown as { scrollIntoView?: () => void };
    const original = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      render(<CompletionPaletteHarness store={store as never} />);
      const textarea = screen.getByRole("textbox");
      await act(async () => {
        typeDraft(textarea, "#");
      });
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      scrolled.length = 0;
      fireEvent.keyDown(textarea, { key: "ArrowDown" });

      expect(scrolled.map((element) => element.textContent)).toEqual([
        "Pull requests",
        "Fix approvals#90",
      ]);
    } finally {
      if (original) {
        proto.scrollIntoView = original;
      } else {
        delete proto.scrollIntoView;
      }
    }
  });

  test("shows the host warning when issues are unavailable", async () => {
    const store = fakeStore({
      requestIssues: async () => ({ repo: "", issues: [], warning: "Sign in to GitHub." }),
    });
    render(<CompletionPaletteHarness store={store as never} />);

    await act(async () => {
      typeDraft(screen.getByRole("textbox"), "#");
    });

    expect(screen.getByText("Sign in to GitHub.")).toBeTruthy();
  });

  test("adds later pages and puts an exact number match first across groups", async () => {
    const pullRequest = { number: 125, title: "Update deps", isPullRequest: true, isDraft: false };
    const issue = { number: 12, title: "Login crash", isPullRequest: false, isDraft: false };
    let addPage: (catalog: unknown) => void = () => {};
    const store = fakeStore({
      requestIssues: async (onUpdate) => {
        addPage = onUpdate;
        return { repo: "owner/repo", issues: [pullRequest] };
      },
    });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");

    await act(async () => {
      typeDraft(textarea, "fix #12");
    });
    expect(screen.getByText("Update deps")).toBeTruthy();
    expect(screen.queryByText("Login crash")).toBeNull();
    act(() => {
      addPage({ repo: "owner/repo", issues: [pullRequest, issue] });
    });

    const headers = screen.getAllByRole("button", { expanded: true });
    expect(headers.map((button) => button.textContent)).toEqual(["Issues", "Pull requests"]);
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(draftOf(textarea)).toBe("fix issue://owner/repo/12 ");
  });

  test("keeps a row picked with the arrow keys when a later page adds rows above it", async () => {
    const issue = (number: number, isPullRequest: boolean) => ({
      number,
      title: `Entry ${number}`,
      isPullRequest,
      isDraft: false,
    });
    let addPage: (catalog: unknown) => void = () => {};
    const store = fakeStore({
      requestIssues: async (onUpdate) => {
        addPage = onUpdate;
        return { repo: "owner/repo", issues: [issue(125, false), issue(124, false)] };
      },
    });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");

    await act(async () => {
      typeDraft(textarea, "#12");
    });
    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    act(() => {
      addPage({
        repo: "owner/repo",
        issues: [issue(125, false), issue(124, false), issue(123, true)],
      });
    });

    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(draftOf(textarea)).toBe("issue://owner/repo/124 ");
  });

  test("filters a catalog that resolves after its mention query is typed", async () => {
    const store = new HostStore();
    const requests: { kind: string; requestId: string }[] = [];
    store.sendIntent = (intent) => {
      if (intent.kind === "requestMentions") {
        requests.push(intent);
      }
    };
    render(<CompletionPaletteHarness store={store} />);
    const textarea = screen.getByRole("textbox");

    await act(async () => {
      typeDraft(textarea, "@");
    });
    await act(async () => {
      typeDraft(textarea, "@app");
    });
    await act(async () => {
      store.handleMessage({
        kind: "mentionResults",
        requestId: requests[0]!.requestId,
        paths: ["src/App.tsx"],
        maxResults: 10,
      });
    });

    expect(screen.getByText("App.tsx")).toBeTruthy();
    expect(requests).toHaveLength(1);
  });

  test("refreshes a new mention token without rediscovering while it is filtered", async () => {
    const store = new HostStore();
    const requests: { kind: string; requestId: string }[] = [];
    store.sendIntent = (intent) => {
      if (intent.kind === "requestMentions") {
        requests.push(intent);
      }
    };
    render(<CompletionPaletteHarness store={store} />);
    const textarea = screen.getByRole("textbox");

    await act(async () => {
      typeDraft(textarea, "@");
    });
    await act(async () => {
      typeDraft(textarea, "@old");
    });
    expect(requests).toHaveLength(1);
    await act(async () => {
      typeDraft(textarea, "@old @");
    });

    expect(requests).toHaveLength(2);
  });

  test("opens at once with a loading notice until files or issues arrive", async () => {
    // Neither catalog answers.
    const store = fakeStore({
      requestMentions: () => ({ catalog: new Promise(() => {}), cancel: () => {} }),
      requestIssues: () => new Promise(() => {}),
    });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");

    await act(async () => {
      typeDraft(textarea, "@");
    });
    expect(screen.getByRole("status").textContent).toBe("Loading files…");

    await act(async () => {
      typeDraft(textarea, "#");
    });
    expect(screen.getByRole("status").textContent).toBe("Loading issues and pull requests…");
  });

  test("closes the loading notice when nothing matches", async () => {
    const files = Promise.withResolvers<{ paths: string[]; maxResults: number }>();
    const store = fakeStore({
      requestMentions: () => ({ catalog: files.promise, cancel: () => {} }),
    });
    render(<CompletionPaletteHarness store={store as never} />);

    await act(async () => {
      typeDraft(screen.getByRole("textbox"), "@zzz");
    });
    expect(screen.getByRole("status")).toBeTruthy();
    await act(async () => {
      files.resolve({ paths: ["a.ts"], maxResults: 10 });
    });

    expect(screen.queryByRole("listbox")).toBeNull();
  });

  test("shows the last files at once and keeps the chosen row when fresh ones replace them", async () => {
    const fresh = Promise.withResolvers<{ paths: string[]; maxResults: number }>();
    const answers = [
      Promise.resolve({ paths: ["b.ts", "c.ts", "gone.ts"], maxResults: 10 }),
      fresh.promise,
    ];
    const store = fakeStore({
      requestMentions: () => ({ catalog: answers.shift()!, cancel: () => {} }),
    });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");

    // The second palette shows the first one's files before its own request answers.
    await type(textarea, "@", "closed", "@");
    expect(screen.getByText("gone.ts")).toBeTruthy();
    fireEvent.keyDown(textarea, { key: "ArrowDown" });

    // The fresh list drops the deleted file and adds one above the chosen row.
    await act(async () => {
      fresh.resolve({ paths: ["a.ts", "b.ts", "c.ts"], maxResults: 10 });
    });
    expect(screen.queryByText("gone.ts")).toBeNull();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(draftOf(textarea)).toBe("@c.ts ");
  });

  test("a failed refresh replaces the last files, so Enter cannot pick a hidden one", async () => {
    const answers = [
      Promise.resolve({ paths: ["a.ts"], maxResults: 10 }),
      Promise.reject(new Error("failed")),
    ];
    answers[1]!.catch(() => {});
    const store = fakeStore({
      requestMentions: () => ({ catalog: answers.shift()!, cancel: () => {} }),
    });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");

    await type(textarea, "@", "closed", "@");

    expect(screen.getByText("Couldn’t load files.")).toBeTruthy();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(draftOf(textarea)).not.toContain("a.ts");
  });

  test("shows the loading notice while no last file matches, then the fresh match", async () => {
    const fresh = Promise.withResolvers<{ paths: string[]; maxResults: number }>();
    const answers = [Promise.resolve({ paths: ["a.ts"], maxResults: 10 }), fresh.promise];
    const store = fakeStore({
      requestMentions: () => ({ catalog: answers.shift()!, cancel: () => {} }),
    });
    render(<CompletionPaletteHarness store={store as never} />);

    await type(screen.getByRole("textbox"), "@", "closed", "@new");
    expect(screen.getByRole("status")).toBeTruthy();
    await act(async () => {
      fresh.resolve({ paths: ["a.ts", "new.ts"], maxResults: 10 });
    });

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("new.ts")).toBeTruthy();
  });

  test.each([
    ["workspace folders", { workspaceFolders: ["/workspace", "/other"] }],
    ["working folder", { workingFolder: "/other" }],
  ])("does not reuse the last files after the %s change", async (_name, changed) => {
    let snapshot = {};
    const answers = [
      Promise.resolve({ paths: ["a.ts"], maxResults: 10 }),
      new Promise<never>(() => {}),
    ];
    const store = fakeStore({
      snapshot: () => snapshot,
      requestMentions: () => ({ catalog: answers.shift()!, cancel: () => {} }),
    });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");

    await type(textarea, "@");
    expect(screen.getByText("a.ts")).toBeTruthy();
    await type(textarea, "closed");
    snapshot = changed;
    await type(textarea, "@");

    expect(screen.queryByText("a.ts")).toBeNull();
    expect(screen.getByRole("status")).toBeTruthy();
  });

  test("reuses the last issues, later pages included, only while the active file is the same", async () => {
    let activeFile = "/workspace/a.ts";
    let addPage: (catalog: unknown) => void = () => {};
    const issue = (number: number) => ({
      number,
      title: `Entry ${number}`,
      isPullRequest: false,
      isDraft: false,
    });
    const answers: Promise<unknown>[] = [
      Promise.resolve({ repo: "owner/repo", issues: [issue(2)] }),
      new Promise(() => {}),
      new Promise(() => {}),
    ];
    const store = fakeStore({
      snapshot: () => ({ activeFile }),
      requestIssues: async (onUpdate) => {
        addPage = onUpdate;

        return answers.shift();
      },
    });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");

    await type(textarea, "#");
    act(() => {
      addPage({ repo: "owner/repo", issues: [issue(2), issue(1)] });
    });
    await type(textarea, "closed", "#");
    expect(screen.getAllByRole("option")).toHaveLength(2);

    // Another file can belong to another repository, such as a submodule.
    await type(textarea, "closed");
    activeFile = "/workspace/sub/b.ts";
    await type(textarea, "#");
    expect(screen.queryByRole("option")).toBeNull();
    expect(screen.getByRole("status")).toBeTruthy();
  });

  test("a file switch while the issue list is open hides its rows at once and drops a late reply", async () => {
    let activeFile = "/workspace/a.ts";
    const catalog = (number: number) => ({
      repo: "owner/repo",
      issues: [{ number, title: `Entry ${number}`, isPullRequest: false, isDraft: false }],
    });
    const late = Promise.withResolvers<unknown>();
    const answers = [Promise.resolve(catalog(1)), late.promise];
    // Each request starts after the first render for its file, so this counts the rows it left.
    const rowsAtRequest: number[] = [];
    const store = fakeStore({
      snapshot: () => ({ activeFile }),
      requestIssues: async () => {
        rowsAtRequest.push(screen.queryAllByRole("option").length);

        return answers.shift() ?? new Promise(() => {});
      },
    });
    const { rerender } = render(<CompletionPaletteHarness store={store as never} />);
    const switchFile = async (path: string) => {
      activeFile = path;
      await act(async () => {
        rerender(<CompletionPaletteHarness store={store as never} />);
      });
    };
    await type(screen.getByRole("textbox"), "#");
    expect(screen.getByText("Entry 1")).toBeTruthy();

    // The rows of the first file are gone before the second file's request starts.
    await switchFile("/workspace/sub/b.ts");
    expect(rowsAtRequest).toEqual([0, 0]);
    expect(screen.getByRole("status")).toBeTruthy();

    // The second file's reply arrives when a third one is active: neither shown nor remembered.
    await switchFile("/workspace/other/c.ts");
    await act(async () => {
      late.resolve(catalog(2));
    });
    expect(screen.queryByRole("option")).toBeNull();
    await switchFile("/workspace/sub/b.ts");
    expect(screen.queryByRole("option")).toBeNull();
    expect(rowsAtRequest).toHaveLength(4);
  });

  test("does not show an old issue warning while a new request runs", async () => {
    const answers: Promise<unknown>[] = [
      Promise.resolve({ repo: "", issues: [], warning: "Sign in to GitHub." }),
      new Promise(() => {}),
    ];
    const store = fakeStore({ requestIssues: async () => answers.shift() });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");

    await type(textarea, "#", "closed", "#");

    expect(screen.queryByText("Sign in to GitHub.")).toBeNull();
    expect(screen.getByRole("status")).toBeTruthy();
  });

  test("groups a matching provider's models without showing unrelated providers", async () => {
    const store = fakeStore({
      requestModels: async () => [
        {
          id: "opencode/minimax-m2.5",
          name: "MiniMax M2.5",
          provider: "opencode",
          contextWindow: null,
          reasoning: false,
          cost: { input: 0, output: 0 },
        },
        {
          id: "gpt-5.3",
          name: "GPT-5.3",
          provider: "openai",
          contextWindow: null,
          reasoning: false,
          cost: { input: 0, output: 0 },
        },
      ],
    });
    render(<CompletionPaletteHarness store={store as never} />);

    await act(async () => {
      typeDraft(screen.getByRole("textbox"), "$opencode");
    });

    expect(screen.getByRole("button", { name: "OpenCode" })).toBeTruthy();
    expect(screen.getByText("MiniMax M2.5")).toBeTruthy();
    expect(screen.queryByText("GPT-5.3")).toBeNull();
  });

  test("Escape leaves search mode for the rest of the token, and the next token opens it again", async () => {
    const store = fakeStore({
      requestModels: async () => [
        {
          id: "gpt-5.3",
          name: "GPT-5.3",
          provider: "openai",
          contextWindow: null,
          reasoning: false,
          cost: { input: 0, output: 0 },
        },
      ],
    });
    render(<CompletionPaletteHarness store={store as never} />);
    const textarea = screen.getByRole("textbox");

    // Escape closes the open model search.
    await type(textarea, "$gpt");
    expect(screen.getByText("GPT-5.3")).toBeTruthy();
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();

    // Typing more of the same token keeps it plain text.
    await type(textarea, "$gpt-5");
    expect(screen.queryByRole("listbox")).toBeNull();

    // A new token after whitespace opens search again.
    await type(textarea, "$gpt-5 $gpt");
    expect(screen.getByText("GPT-5.3")).toBeTruthy();
  });

  test("a slash after other text lists only skills", () => {
    render(
      <CompletionPaletteHarness
        store={fakeStore() as never}
        availableCommands={[
          { name: "compact", source: "builtin" },
          { name: "skill:caveman", source: "skill" },
        ]}
      />,
    );
    const textarea = screen.getByRole("textbox");

    // Both names contain the query, but omp runs only the skill at this position.
    typeDraft(textarea, "fix /c");
    expect(screen.getByText("skill:caveman")).toBeTruthy();
    expect(screen.queryByText("compact")).toBeNull();

    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(draftOf(textarea)).toBe("fix /skill:caveman");
  });

  test("lists a command's argument hint and, after the command, its subcommands", () => {
    render(
      <CompletionPaletteHarness
        store={fakeStore() as never}
        availableCommands={[
          {
            name: "jobs",
            source: "builtin",
            input: { hint: "[full|kill <id>|kill all]" },
            subcommands: [
              { name: "full", description: "Show full command lines" },
              { name: "kill", description: "Cancel a job", usage: "<id>|all" },
            ],
          },
        ]}
      />,
    );
    const textarea = screen.getByRole("textbox");

    // The command row shows the shape of its arguments.
    typeDraft(textarea, "/jo");
    expect(screen.getByText("[full|kill <id>|kill all]")).toBeTruthy();

    // The space after the command opens its subcommands, filtered as the argument is typed.
    typeDraft(textarea, "/jobs ");
    expect(screen.getAllByRole("option")).toHaveLength(2);
    typeDraft(textarea, "/jobs k");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByText("<id>|all")).toBeTruthy();

    // Picking completes the subcommand and leaves the caret ready for its value.
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(draftOf(textarea)).toBe("/jobs kill ");
    expect(screen.queryByRole("listbox")).toBeNull();

    // An argument that matches no subcommand is free text, so Enter stays free to send.
    typeDraft(textarea, "/jobs soon");
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});

describe("useCompletionPalette translations", () => {
  // Every case installs a pseudo bundle and drops it again, so the rest of the file reads English.
  afterEach(() => {
    delete window.__OMP_L10N__;
    l10n.config({ contents: {} });
  });

  test("the slash group headers and the issue groups show the display language", async () => {
    // The host injects the bundle before the page bundle runs; the page installs it.
    window.__OMP_L10N__ = {
      bundle: {
        Skills: "Competenze",
        "Oh My Pi commands": "Comandi Oh My Pi",
        "Pull requests": "Richieste di pull",
      },
    };
    configureWebviewL10n();
    const store = fakeStore({
      requestIssues: async () => ({
        repo: "owner/repo",
        issues: [{ number: 90, title: "Fix approvals", isPullRequest: true, isDraft: false }],
      }),
    });
    render(
      <CompletionPaletteHarness
        store={store as never}
        availableCommands={[
          { name: "compact", source: "builtin" },
          { name: "skill:review", source: "skill" },
        ]}
      />,
    );
    const textarea = screen.getByRole("textbox");

    typeDraft(textarea, "/");
    expect(screen.getByRole("button", { name: "Comandi Oh My Pi" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Competenze" })).toBeTruthy();

    await act(async () => {
      typeDraft(textarea, "#");
    });
    expect(screen.getByRole("button", { name: "Richieste di pull" })).toBeTruthy();
  });

  test("two groups whose labels translate alike stay separate and collapse apart", async () => {
    // A language may translate both headers the same; the kind, not the label, is the identity.
    window.__OMP_L10N__ = { bundle: { "Pull requests": "Voci", Issues: "Voci" } };
    configureWebviewL10n();
    const store = fakeStore({
      requestIssues: async () => ({
        repo: "owner/repo",
        issues: [
          { number: 90, title: "Fix approvals", isPullRequest: true, isDraft: false },
          { number: 83, title: "Add # palette", isPullRequest: false, isDraft: false },
        ],
      }),
    });
    render(<CompletionPaletteHarness store={store as never} />);

    await act(async () => {
      typeDraft(screen.getByRole("textbox"), "#");
    });

    // Both headers render, and collapsing the first leaves the second one's row visible.
    const headers = screen.getAllByRole("button", { name: "Voci" });
    expect(headers).toHaveLength(2);
    fireEvent.click(headers[0]!);
    expect(screen.queryByText("Fix approvals")).toBeNull();
    expect(screen.getByText("Add # palette")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Voci" })[1]?.getAttribute("aria-expanded")).toBe(
      "true",
    );
  });
});
