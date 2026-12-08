// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen } from "@testing-library/react";
import * as l10n from "@vscode/l10n";
import { afterEach, describe, expect, test } from "bun:test";
import { useRef, useState } from "react";
import type { RpcAvailableSlashCommand } from "../../../protocol/omp";
import { configureWebviewL10n } from "../../l10n";
import { HostStore } from "../../state/store";
import { CompletionPalette } from "../CompletionPalette/CompletionPalette";
import { useCompletionPalette } from "./use-completion-palette";

function fakeStore(
  overrides: Partial<{
    requestMentions: () => {
      catalog: Promise<{ paths: string[]; maxResults: number }>;
      cancel: () => void;
    };
    requestModels: () => Promise<unknown[]>;
    requestIssues: (onUpdate: (catalog: unknown) => void) => Promise<unknown>;
    workspaceFolders: readonly string[];
  }> = {},
) {
  const workspaceFolders = overrides.workspaceFolders ?? ["/workspace"];
  const sentIntents: unknown[] = [];
  return {
    sentIntents,
    sendIntent: (intent: unknown) => sentIntents.push(intent),
    // The palette reads workspace roots through the host snapshot hook.
    getSnapshot: () => ({
      workingFolder: "/workspace",
      workspaceFolders,
    }),
    subscribe: () => () => {},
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
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const palette = useCompletionPalette(store, availableCommands, text, setText, textareaRef);

  return (
    <>
      <CompletionPalette palette={palette} />
      <textarea
        ref={textareaRef}
        aria-label="Message"
        value={text}
        onChange={(event) =>
          palette.applyText(
            event.target.value,
            event.target.selectionStart ?? event.target.value.length,
          )
        }
        onKeyDown={(event) => palette.onPaletteKeyDown(event)}
      />
    </>
  );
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

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "/comp" } });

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

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "/caveman" } });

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

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "/" } });

    const rows = screen.getAllByRole("option");
    expect(rows[0]?.querySelector(".codicon-terminal")).toBeTruthy();
    expect(rows[1]?.querySelector(".codicon-zap")).toBeTruthy();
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

    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "/" } });
    const skills = screen.getByRole("button", { name: "Skills" });
    fireEvent.click(skills);
    expect(skills.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("skill:review")).toBeNull();
    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(textarea.value).toBe("/deploy");
  });

  test("picking a slash command replaces its trigger and closes the palette", () => {
    const store = fakeStore();
    render(
      <CompletionPaletteHarness
        store={store as never}
        availableCommands={[{ name: "compact", source: "builtin" }]}
      />,
    );

    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "/comp" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(textarea.value).toBe("/compact");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  test("Tab accepts a slash command while Shift+Tab leaves the palette untouched", () => {
    // Render the palette with one matching slash command.
    const store = fakeStore();
    render(
      <CompletionPaletteHarness
        store={store as never}
        availableCommands={[{ name: "compact", source: "builtin" }]}
      />,
    );
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "/comp" } });

    // Shift+Tab belongs to the composer's thinking shortcut, not completion acceptance.
    fireEvent.keyDown(textarea, { key: "Tab", shiftKey: true });
    expect(textarea.value).toBe("/comp");
    expect(screen.getByRole("listbox")).toBeTruthy();

    // Plain Tab still accepts the highlighted command.
    fireEvent.keyDown(textarea, { key: "Tab" });
    expect(textarea.value).toBe("/compact");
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
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    await act(async () => {
      fireEvent.change(textarea, { target: { value: "@" } });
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
      fireEvent.change(textarea, { target: { value: "@apts" } });
    });

    expect(screen.getByText("src/")).toBeTruthy();
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(textarea.value).toBe("@src/App.tsx ");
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
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    await act(async () => {
      fireEvent.change(textarea, { target: { value: "@config" } });
    });

    expect(screen.getAllByText("config.ts")).toHaveLength(2);
    expect(screen.getByText("repo-a/src/")).toBeTruthy();
    expect(screen.getByText("repo-b/src/")).toBeTruthy();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(textarea.value).toBe("@/repo-a/src/config.ts ");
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
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    // Pick the entry from the @ palette.
    await act(async () => {
      fireEvent.change(textarea, { target: { value: "@config" } });
    });
    fireEvent.keyDown(textarea, { key: "Enter" });

    // The inserted mention is quoted so the space does not split the path.
    expect(textarea.value).toBe('@"/Users/First Last/repo-b/src/config.ts" ');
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
      fireEvent.change(textarea, { target: { value: "@" } });
      fireEvent.change(textarea, { target: { value: "closed" } });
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
      fireEvent.change(textarea, { target: { value: "@" } });
    });
    const firstRequestId = requests[0]!.requestId;
    await act(async () => {
      fireEvent.change(textarea, { target: { value: "closed" } });
    });
    await act(async () => {
      fireEvent.change(textarea, { target: { value: "@" } });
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
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    await act(async () => {
      fireEvent.change(textarea, { target: { value: "$gpt-5.3" } });
    });
    expect(screen.getByText("GPT-5.3")).toBeTruthy();
    expect(screen.queryByText("Claude Sonnet 5")).toBeNull();
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(textarea.value).toBe("");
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
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    await act(async () => {
      fireEvent.change(textarea, { target: { value: "$shared" } });
    });
    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(store.sentIntents).toEqual([{ kind: "setModel", provider: "beta", modelId: "shared" }]);
  });

  test("groups issues and pull requests, filters them and inserts an owner/repo reference", async () => {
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
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    await act(async () => {
      fireEvent.change(textarea, { target: { value: "see #appro" } });
    });
    expect(screen.getByRole("button", { name: "Pull requests" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Issues" })).toBeNull();
    expect(screen.getByText("Fix approvals")).toBeTruthy();
    expect(screen.queryByText("Add # palette")).toBeNull();
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(textarea.value).toBe("see owner/repo#90 ");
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
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "#" } });
    });

    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Pull requests",
      "Issues",
    ]);
    const draft = screen.getByText("Try layout").closest("[role=option]");
    expect(draft?.getAttribute("data-open")).toBe("false");
    expect(draft?.querySelector(".codicon-git-pull-request-draft")).toBeTruthy();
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
        fireEvent.change(textarea, { target: { value: "#" } });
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
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "#" } });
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
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    await act(async () => {
      fireEvent.change(textarea, { target: { value: "fix #12" } });
    });
    expect(screen.getByText("Update deps")).toBeTruthy();
    expect(screen.queryByText("Login crash")).toBeNull();
    act(() => {
      addPage({ repo: "owner/repo", issues: [pullRequest, issue] });
    });

    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Issues",
      "Pull requests",
    ]);
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(textarea.value).toBe("fix owner/repo#12 ");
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
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    await act(async () => {
      fireEvent.change(textarea, { target: { value: "#12" } });
    });
    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    act(() => {
      addPage({
        repo: "owner/repo",
        issues: [issue(125, false), issue(124, false), issue(123, true)],
      });
    });

    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(textarea.value).toBe("owner/repo#124 ");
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
      fireEvent.change(textarea, { target: { value: "@" } });
    });
    await act(async () => {
      fireEvent.change(textarea, { target: { value: "@app" } });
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
      fireEvent.change(textarea, { target: { value: "@" } });
    });
    await act(async () => {
      fireEvent.change(textarea, { target: { value: "@old" } });
    });
    expect(requests).toHaveLength(1);
    await act(async () => {
      fireEvent.change(textarea, { target: { value: "@old @" } });
    });

    expect(requests).toHaveLength(2);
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
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "$opencode" } });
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
    const type = async (value: string) => {
      await act(async () => {
        fireEvent.change(textarea, { target: { value } });
      });
    };

    // Escape closes the open model search.
    await type("$gpt");
    expect(screen.getByText("GPT-5.3")).toBeTruthy();
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();

    // Typing more of the same token keeps it plain text.
    await type("$gpt-5");
    expect(screen.queryByRole("listbox")).toBeNull();

    // A new token after whitespace opens search again.
    await type("$gpt-5 $gpt");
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
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    // Both names contain the query, but omp runs only the skill at this position.
    fireEvent.change(textarea, { target: { value: "fix /c" } });
    expect(screen.getByText("skill:caveman")).toBeTruthy();
    expect(screen.queryByText("compact")).toBeNull();

    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(textarea.value).toBe("fix /skill:caveman");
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
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    // The command row shows the shape of its arguments.
    fireEvent.change(textarea, { target: { value: "/jo" } });
    expect(screen.getByText("[full|kill <id>|kill all]")).toBeTruthy();

    // The space after the command opens its subcommands, filtered as the argument is typed.
    fireEvent.change(textarea, { target: { value: "/jobs " } });
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.change(textarea, { target: { value: "/jobs k" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByText("<id>|all")).toBeTruthy();

    // Picking completes the subcommand and leaves the caret ready for its value.
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(textarea.value).toBe("/jobs kill ");
    expect(screen.queryByRole("listbox")).toBeNull();

    // An argument that matches no subcommand is free text, so Enter stays free to send.
    fireEvent.change(textarea, { target: { value: "/jobs soon" } });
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

    fireEvent.change(textarea, { target: { value: "/" } });
    expect(screen.getByRole("button", { name: "Comandi Oh My Pi" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Competenze" })).toBeTruthy();

    await act(async () => {
      fireEvent.change(textarea, { target: { value: "#" } });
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
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "#" } });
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
