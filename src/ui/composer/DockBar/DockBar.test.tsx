// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import * as l10n from "@vscode/l10n";
import { afterEach, describe, expect, test } from "bun:test";
import { Profiler, createRef, type RefObject } from "react";
import { btwTopic, readySnapshot, settledSession } from "../../../../test/fixtures/host-state";
import type { RpcSessionState } from "../../../protocol/omp";
import type {
  ConversationIntent,
  ConversationMessage,
  ModelSummary,
} from "../../../protocol/webview-messages";
import { configureWebviewL10n } from "../../l10n";
import { HostStore } from "../../state/store";
import { DockBar } from "./DockBar";

/**
 * Minimal stand-in for HostStore: records intents, answers requestModels
 * and requestSessionStats.
 */
interface FakeStore {
  readonly sentIntents: unknown[];
  /**
   * Records a host intent.
   *
   * @param intent the intent to record
   */
  sendIntent(intent: unknown): void;
  /**
   * Retrieves the model catalog.
   *
   * @returns the available models
   */
  requestModels(): Promise<readonly ModelSummary[]>;
  /**
   * Finds one model in the canned catalog.
   *
   * @param provider the provider id
   * @param id the catalog id
   * @returns the matching model, if any
   */
  findModel(provider: string | undefined, id: string): Promise<ModelSummary | undefined>;
  /**
   * Retrieves session statistics.
   *
   * @returns the statistics summary
   */
  requestSessionStats(): Promise<{
    userMessages: number;
    assistantMessages: number;
    toolCalls: number;
    totalMessages: number;
    tokens: {
      input: number;
      output: number;
      reasoning: number;
      cacheRead: number;
      cacheWrite: number;
      total: number;
    };
    cost: number;
  }>;
  /**
   * Subscribes to snapshot changes; the double never changes.
   *
   * @returns a function that removes the listener
   */
  subscribe(): () => void;
  /**
   * Reads the rendered snapshot; the dock reads its context figures from it.
   *
   * @returns no snapshot, so the context ring stays hidden
   */
  getSnapshot(): undefined;
}

const CATALOG: readonly ModelSummary[] = [
  {
    id: "claude-sonnet-5",
    name: "Claude Sonnet 5",
    provider: "anthropic",
    contextWindow: 200000,
    reasoning: true,
    cost: { input: 3, output: 15 },
  },
  {
    id: "gpt-5.6",
    name: "GPT-5.6",
    provider: "openai",
    contextWindow: 400000,
    reasoning: true,
    cost: { input: 1.25, output: 10 },
  },
];

/**
 * Creates a store double with recorded intents and canned replies.
 *
 * @returns the fake store
 */
function fakeStore(): FakeStore {
  const sentIntents: unknown[] = [];

  return {
    sentIntents,
    /**
     * Records a host intent.
     *
     * @param intent the intent to record
     * @returns the number of recorded intents
     */
    sendIntent: (intent) => sentIntents.push(intent),
    /**
     * Returns the canned model catalog.
     *
     * @returns the available models
     */
    requestModels: () => Promise.resolve(CATALOG),
    /**
     * Finds a model in the canned catalog.
     *
     * @param provider the provider id
     * @param id the catalog id
     * @returns the matching model, if any
     */
    findModel: (provider, id) =>
      Promise.resolve(CATALOG.find((model) => model.provider === provider && model.id === id)),
    /**
     * Records a statistics request and returns a canned summary.
     *
     * @returns the session statistics
     */
    requestSessionStats: () => {
      sentIntents.push({ kind: "requestSessionStats", requestId: "stats-1" });

      return Promise.resolve({
        userMessages: 2,
        assistantMessages: 3,
        toolCalls: 5,
        totalMessages: 7,
        tokens: { input: 100, output: 200, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 300 },
        cost: 0.5,
      });
    },
    /**
     * Accepts a listener the double never calls.
     *
     * @returns a no-op removal
     */
    subscribe: () => () => {},
    /**
     * Reports no snapshot.
     *
     * @returns undefined
     */
    getSnapshot: () => undefined,
  };
}

const MODEL_SESSION = {
  model: {
    id: "claude-sonnet-5",
    name: "Claude Sonnet 5",
    provider: "anthropic",
    contextWindow: 200000,
    reasoning: true,
    cost: { input: 3, output: 15 },
    thinking: { efforts: ["low", "medium", "high"] },
  },
  thinkingLevel: "medium",
} as unknown as RpcSessionState;

const PLAIN_SESSION = {
  model: {
    id: "gpt-5.6-fast",
    name: "GPT-5.6 Fast",
    provider: "openai",
    contextWindow: 400000,
    reasoning: false,
    cost: { input: 1, output: 2 },
  },
  thinkingLevel: undefined,
} as unknown as RpcSessionState;

const AUTO_SESSION = {
  ...MODEL_SESSION,
  configuredThinkingLevel: "auto",
  thinkingLevel: "high",
} as unknown as RpcSessionState;

/**
 * Renders the dock with a fake store and selected mode state.
 *
 * @param sessionState the current session state
 * @param store the fake host store
 * @param activeModeToggles enabled mode toggles
 * @param unavailableModeToggles unavailable mode toggles
 * @param cycleThinkingRef optional ref receiving the circular thinking step callback
 * @returns the rendered dock utilities
 */
function renderDockBar(
  sessionState: RpcSessionState | undefined,
  store: FakeStore,
  activeModeToggles: readonly ("advisor" | "fast" | "extendedContext" | "computer")[] = [],
  unavailableModeToggles: readonly ("advisor" | "fast" | "extendedContext" | "computer")[] = [],
  cycleThinkingRef?: RefObject<(() => void) | null>,
) {
  return render(
    <DockBar
      sessionState={sessionState}
      isStreaming={false}
      canSend={false}
      onSend={() => {}}
      store={store as never}
      activeModeToggles={activeModeToggles}
      unavailableModeToggles={unavailableModeToggles}
      cycleThinkingRef={cycleThinkingRef}
    />,
  );
}

/**
 * Finds the title line of the Advisor row in the open Modes popover.
 *
 * @returns the title line, or null when the popover is closed
 */
function advisorTitle(): Element | null {
  return (
    screen
      .queryByRole("switch", { name: "Advisor" })
      ?.closest(".omp-mode-toggle-row")
      ?.querySelector(".omp-mode-toggle-title") ?? null
  );
}

/**
 * Retrieves the intents recorded by the fake store.
 *
 * @param store the fake host store
 * @returns the recorded intents
 */
function sentIntents(store: FakeStore): unknown[] {
  return store.sentIntents;
}

describe("DockBar", () => {
  test("no active toggles still renders a clickable 'Modes' chip, not nothing", () => {
    const store = fakeStore();
    renderDockBar(PLAIN_SESSION, store, []);
    const chip = document.querySelector(".omp-mode-chip");
    expect(chip?.textContent).toBe("Modes");
  });

  test("one active toggle shows its icon and label", () => {
    const store = fakeStore();
    renderDockBar(PLAIN_SESSION, store, ["advisor"]);
    const chip = document.querySelector(".omp-mode-chip");
    expect(chip?.textContent).toBe("Advisor");
  });

  test("two or more active toggles collapse to icons only, no label text", () => {
    const store = fakeStore();
    renderDockBar(PLAIN_SESSION, store, ["advisor", "fast"]);
    const chip = document.querySelector(".omp-mode-chip");
    expect(chip?.textContent).toBe("");
    expect(chip?.querySelectorAll(".codicon").length).toBe(2);
  });

  test("clicking the mode chip opens a popover listing every toggle with its description, not just the active ones", () => {
    const store = fakeStore();
    renderDockBar(PLAIN_SESSION, store, ["advisor"]);
    fireEvent.click(document.querySelector(".omp-mode-chip") as HTMLButtonElement);

    const group = screen.getByRole("dialog", { name: "Modes" });
    expect(group.textContent).toContain("Plan");
    expect(group.textContent).toContain("Advisor");
    expect(group.textContent).toContain("Fast");
    expect(group.textContent).toContain("Extended context");
    expect(group.textContent).toContain("Computer use");
    expect(group.textContent).toContain("A second model reviews each turn");
    expect(screen.getAllByRole("switch")).toHaveLength(6);
  });

  test("the Advisor row puts a lone advisor's catalog model on its title line and keeps the description", async () => {
    // Arrange: one running advisor on a model the catalog names.
    const store = fakeStore();
    renderDockBar(
      {
        ...PLAIN_SESSION,
        advisorEnabled: true,
        advisors: [
          {
            name: "default",
            status: "running",
            reviewing: false,
            model: { provider: "openai", id: "gpt-5.6" },
          },
        ],
      },
      store,
      ["advisor"],
    );

    // Act: open the Modes popover.
    fireEvent.click(document.querySelector(".omp-mode-chip") as HTMLButtonElement);

    // Assert: the title line shows the catalog name without the advisor's name, and the description stays.
    const title = advisorTitle();
    await waitFor(() =>
      expect(title?.querySelector(".omp-fixed-pill")?.textContent).toContain("GPT-5.6"),
    );
    expect(title?.textContent).not.toContain("default");
    expect(document.querySelector(".omp-advisor-list")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Modes" }).textContent).toContain(
      "A second model reviews each turn",
    );
  });

  test("a lone advisor that cannot review shows why beside its model on the title line", async () => {
    // Arrange: one advisor that ran out of quota but keeps its model.
    const store = fakeStore();
    renderDockBar(
      {
        ...PLAIN_SESSION,
        advisorEnabled: true,
        advisors: [
          {
            name: "default",
            status: "quota_exhausted",
            reviewing: false,
            model: { provider: "openai", id: "gpt-5.6" },
          },
        ],
      },
      store,
      [],
    );

    // Act: open the Modes popover.
    fireEvent.click(document.querySelector(".omp-mode-chip") as HTMLButtonElement);

    // Assert: the model and the reason share the title line.
    const title = advisorTitle();
    await waitFor(() =>
      expect(title?.querySelector(".omp-fixed-pill")?.textContent).toContain("GPT-5.6"),
    );
    expect(title?.querySelector(".omp-advisor-status")?.textContent).toBe("Quota exhausted");
  });

  test("the Advisor row names each advisor and says why one cannot review, even with the switch off", () => {
    // Arrange: no advisor has a live model, so the switch is off while omp's setting is on.
    const store = fakeStore();
    renderDockBar(
      {
        ...PLAIN_SESSION,
        advisorEnabled: true,
        advisors: [
          { name: "security", status: "no_model", reviewing: false },
          { name: "style", status: "paused", reviewing: false },
          {
            name: "perf",
            status: "error",
            reviewing: false,
            model: { provider: "openai", id: "gpt-5.6-fast" },
          },
        ],
      },
      store,
      [],
    );

    // Act: open the Modes popover.
    fireEvent.click(document.querySelector(".omp-mode-chip") as HTMLButtonElement);

    // Assert: each advisor has a named line with its reason, and the title line has no model.
    const rows = [...document.querySelectorAll(".omp-advisor-list-row")];
    expect(rows.map((row) => row.querySelector(".omp-advisor-list-name")?.textContent)).toEqual([
      "security",
      "style",
      "perf",
    ]);
    expect(rows[0]?.textContent).toContain("No model");
    expect(rows[1]?.textContent).toContain("Paused");
    expect(rows[2]?.textContent).toContain("Error");
    expect(rows[2]?.querySelector(".omp-fixed-pill")?.textContent).toContain("gpt-5.6-fast");
    expect(document.querySelector(".omp-mode-toggle-title .omp-fixed-pill")).toBeNull();
  });

  test("the Advisor row hides the advisors while omp has the advisor off", () => {
    // Arrange: omp still lists an advisor, but its advisor setting is off.
    const store = fakeStore();
    renderDockBar(
      {
        ...PLAIN_SESSION,
        advisorEnabled: false,
        advisors: [
          {
            name: "default",
            status: "running",
            reviewing: false,
            model: { provider: "openai", id: "gpt-5.6" },
          },
        ],
      },
      store,
      [],
    );

    // Act: open the Modes popover.
    fireEvent.click(document.querySelector(".omp-mode-chip") as HTMLButtonElement);

    // Assert: only the title and description show.
    expect(document.querySelector(".omp-mode-toggle-title .omp-control-group")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Modes" }).textContent).toContain(
      "A second model reviews each turn",
    );
  });

  test("opening the Modes popover reads omp's state again", () => {
    // Arrange: a dock with no recorded intents.
    const store = fakeStore();
    renderDockBar(PLAIN_SESSION, store, []);

    // Act: open the Modes popover.
    fireEvent.click(document.querySelector(".omp-mode-chip") as HTMLButtonElement);

    // Assert: the popover asks the host for a fresh state, which advisor stops do not push.
    expect(sentIntents(store)).toContainEqual({ kind: "refreshSessionState" });
  });

  test("disabling the dock closes an open picker so it cannot send selections", () => {
    // Open the modes picker on a connected dock.
    const store = fakeStore();
    const props = {
      sessionState: PLAIN_SESSION,
      isStreaming: false,
      canSend: false,
      onSend: () => {},
      store: store as never,
    };
    const { rerender } = render(<DockBar {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Modes" }));
    expect(screen.getByRole("dialog", { name: "Modes" })).toBeTruthy();

    // Losing the connection removes the picker and its switches.
    rerender(<DockBar {...props} disabled />);
    expect(screen.queryByRole("dialog", { name: "Modes" })).toBeNull();
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
    // Opening read the state; closing sends nothing.
    expect(sentIntents(store)).toEqual([{ kind: "refreshSessionState" }]);
  });

  test("a disabled dock keeps the read-only context dialog open while mutation controls stay disabled", () => {
    // A disconnected session keeps the last context figures it received.
    const sessionState = settledSession({
      ...PLAIN_SESSION,
      contextUsage: { tokens: 50000, contextWindow: 200000, percent: 25 },
    });
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: readySnapshot({ connectionState: "dead", sessionState }),
    });
    render(
      <DockBar
        sessionState={sessionState}
        isStreaming={false}
        canSend={false}
        onSend={() => {}}
        store={store}
        disabled
      />,
    );

    // Inspect cached usage without enabling controls that send changes.
    fireEvent.click(screen.getByRole("button", { name: /50K of 200K tokens used/ }));
    expect(screen.getByRole("dialog", { name: "Context usage" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Modes" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /GPT-5.6 Fast/ })).toBeDisabled();
  });

  test("unchecking an active toggle in the popover sends '/<name> off' as a prompt", () => {
    const store = fakeStore();
    renderDockBar(PLAIN_SESSION, store, ["advisor"]);
    fireEvent.click(document.querySelector(".omp-mode-chip") as HTMLButtonElement);

    fireEvent.click(screen.getByRole("switch", { name: "Advisor" }));

    expect(sentIntents(store)).toContainEqual({ kind: "prompt", text: "/advisor off" });
  });

  test("checking a toggle from the empty 'Modes' chip's popover sends '/<name> on' as a prompt", () => {
    const store = fakeStore();
    renderDockBar(PLAIN_SESSION, store, []);
    fireEvent.click(document.querySelector(".omp-mode-chip") as HTMLButtonElement);

    fireEvent.click(screen.getByRole("switch", { name: "Fast" }));

    expect(sentIntents(store)).toContainEqual({ kind: "prompt", text: "/fast on" });
  });
  test("a toggle reported unavailable renders a disabled switch with an explanatory description", () => {
    const store = fakeStore();
    renderDockBar(PLAIN_SESSION, store, [], ["fast"]);
    fireEvent.click(document.querySelector(".omp-mode-chip") as HTMLButtonElement);

    const fastSwitch = screen.getByRole("switch", { name: "Fast" }) as HTMLButtonElement;
    expect(fastSwitch.disabled).toBe(true);
    const group = screen.getByRole("dialog", { name: "Modes" });
    expect(group.textContent).toContain("Unavailable for the current model.");
  });

  test("clicking a disabled unavailable switch sends nothing", () => {
    const store = fakeStore();
    renderDockBar(PLAIN_SESSION, store, [], ["fast"]);
    fireEvent.click(document.querySelector(".omp-mode-chip") as HTMLButtonElement);

    fireEvent.click(screen.getByRole("switch", { name: "Fast" }));

    // Only the state read from opening the popover is sent.
    expect(sentIntents(store)).toEqual([{ kind: "refreshSessionState" }]);
  });

  test("a toggle not reported unavailable stays enabled even when another one is", () => {
    const store = fakeStore();
    renderDockBar(PLAIN_SESSION, store, [], ["fast"]);
    fireEvent.click(document.querySelector(".omp-mode-chip") as HTMLButtonElement);

    const advisorSwitch = screen.getByRole("switch", { name: "Advisor" }) as HTMLButtonElement;
    expect(advisorSwitch.disabled).toBe(false);
  });

  test("for a model with no effort surface the slider and Auto are locked, and models can still be picked", () => {
    renderDockBar(PLAIN_SESSION, fakeStore());

    fireEvent.click(screen.getByTitle("This model has no thinking control"));

    const slider = screen.getByRole("slider", { name: "Thinking level" }) as HTMLInputElement;
    expect(slider.disabled).toBe(true);
    const auto = screen.getByRole("switch", { name: "Auto" }) as HTMLButtonElement;
    expect(auto.disabled).toBe(true);
    expect((screen.getByRole("combobox") as HTMLInputElement).disabled).toBe(false);
  });

  test("the effort readout shows the capitalized level with no meter", () => {
    const store = fakeStore();
    const { container } = renderDockBar(MODEL_SESSION, store);

    const button = screen.getByTitle("Thinking level");
    expect(button.textContent).toContain("Medium");
    expect(button.querySelector(".omp-thinking-meter")).toBeNull();
    expect(container.querySelector(".omp-thinking-meter-seg")).toBeNull();
  });

  test("the model picker holds a slider spanning off..high, with auto outside it", () => {
    const store = fakeStore();
    renderDockBar(MODEL_SESSION, store);

    fireEvent.click(screen.getByTitle("Thinking level"));
    expect(screen.getByRole("dialog", { name: "Pick a model" })).toBeTruthy();
    const slider = screen.getByRole("slider", { name: "Thinking level" }) as HTMLInputElement;
    expect(slider.min).toBe("0");
    expect(slider.max).toBe("3"); // off, low, medium, high
    expect(slider.value).toBe("2"); // medium
    expect(slider.getAttribute("aria-valuetext")).toBe("Medium");
    expect(screen.getByLabelText("Auto")).toBeTruthy();
  });

  test("dragging the slider sends setThinkingLevel for the stepped value", () => {
    const store = fakeStore();
    renderDockBar(MODEL_SESSION, store);

    fireEvent.click(screen.getByTitle("Thinking level"));
    const slider = screen.getByRole("slider", { name: "Thinking level" });
    fireEvent.change(slider, { target: { value: "0" } }); // off, the lowest step

    expect(sentIntents(store)).toEqual([{ kind: "setThinkingLevel", level: "off" }]);
  });

  test("the Auto switch sends auto, and while the CLI reports Auto it disables the slider and restores the parked level", () => {
    // Arrange: open the popover on a manual medium level.
    const store = fakeStore();
    const { rerender } = renderDockBar(MODEL_SESSION, store);
    fireEvent.click(screen.getByTitle("Thinking level"));

    // Act: turn Auto on, then deliver the CLI's state with Auto configured and the judge's effort.
    fireEvent.click(screen.getByRole("switch", { name: "Auto" }));
    rerender(
      <DockBar
        sessionState={AUTO_SESSION}
        isStreaming={false}
        canSend={false}
        onSend={() => {}}
        store={store as never}
      />,
    );
    const slider = screen.getByRole("slider", { name: "Thinking level" }) as HTMLInputElement;
    const disabledWhileAuto = slider.disabled;
    fireEvent.click(screen.getByRole("switch", { name: "Auto" }));

    // Assert: the switch follows the CLI, and turning it off sends the parked medium level.
    expect(disabledWhileAuto).toBe(true);
    expect(screen.getByTitle("Thinking level").textContent).toContain("Auto");
    expect(sentIntents(store)).toEqual([
      { kind: "setThinkingLevel", level: "auto" },
      { kind: "setThinkingLevel", level: "medium" },
    ]);
  });

  test("a session the CLI reports in Auto shows Auto, not the judge's concrete effort", () => {
    // Arrange & act: render a session that was already in Auto before the view loaded.
    renderDockBar(AUTO_SESSION, fakeStore());
    fireEvent.click(screen.getByTitle("Thinking level"));

    // Assert: the pill and the switch both read Auto.
    expect(screen.getByTitle("Thinking level").textContent).toContain("Auto");
    expect(screen.getByRole("switch", { name: "Auto" }).getAttribute("aria-checked")).toBe("true");
  });

  test("the slider offers only the selectors the CLI reports, so efforts above the ceiling are hidden", () => {
    // Arrange: the model knows high, but the CLI's selectable list stops at medium.
    const capped = {
      ...MODEL_SESSION,
      thinkingLevels: ["off", "auto", "low", "medium"],
    } as unknown as RpcSessionState;
    renderDockBar(capped, fakeStore());

    // Act: open the popover.
    fireEvent.click(screen.getByTitle("Thinking level"));

    // Assert: off, low and medium are the only steps.
    const slider = screen.getByRole("slider", { name: "Thinking level" }) as HTMLInputElement;
    expect(slider.max).toBe("2");
  });

  test("a model that cannot turn thinking off has no Off step", () => {
    // Arrange: the CLI leaves Off out of the selectable list.
    const store = fakeStore();
    const alwaysThinks = {
      ...MODEL_SESSION,
      thinkingLevels: ["auto", "low", "medium"],
    } as unknown as RpcSessionState;
    renderDockBar(alwaysThinks, store);

    // Act: open the popover and drag to the lowest step.
    fireEvent.click(screen.getByTitle("Thinking level"));
    const slider = screen.getByRole("slider", { name: "Thinking level" }) as HTMLInputElement;
    fireEvent.change(slider, { target: { value: "0" } });

    // Assert: low is the lowest of the two steps.
    expect(slider.max).toBe("1");
    expect(sentIntents(store)).toEqual([{ kind: "setThinkingLevel", level: "low" }]);
  });

  test("cycling asks omp for its next level once per press; a model without efforts sends nothing", () => {
    // Arrange: one dock on a thinking model and one on a plain model.
    const store = fakeStore();
    const cycleThinking = createRef<(() => void) | null>();
    const { unmount } = renderDockBar(MODEL_SESSION, store, [], [], cycleThinking);

    // Act: press twice before any reply, then repeat on a plain model.
    act(() => cycleThinking.current?.());
    act(() => cycleThinking.current?.());
    unmount();
    renderDockBar(PLAIN_SESSION, store, [], [], cycleThinking);
    act(() => cycleThinking.current?.());

    // Assert: omp owns the order, so each press is one cycle request.
    expect(sentIntents(store)).toEqual([
      { kind: "cycleThinkingLevel" },
      { kind: "cycleThinkingLevel" },
    ]);
  });

  test("a model the CLI offers only Off and Auto for still cycles, even without effort metadata", () => {
    // Arrange: a reasoning model with no manual efforts, as omp reports it.
    const store = fakeStore();
    const cycleThinking = createRef<(() => void) | null>();
    const autoOnly = {
      ...PLAIN_SESSION,
      thinkingLevels: ["off", "auto"],
    } as unknown as RpcSessionState;
    renderDockBar(autoOnly, store, [], [], cycleThinking);

    // Act: press the shortcut.
    act(() => cycleThinking.current?.());

    // Assert: the cycle reaches omp and the popover opens.
    expect(sentIntents(store)).toEqual([{ kind: "cycleThinkingLevel" }]);
    expect(screen.getByRole("dialog", { name: "Pick a model" })).toBeTruthy();
  });

  test("cycling opens the popover beside the composer; Escape, typing, Enter or a click there closes it", () => {
    const store = fakeStore();
    const cycleThinking = createRef<(() => void) | null>();
    renderDockBar(MODEL_SESSION, store, [], [], cycleThinking);
    const input = document.body.appendChild(document.createElement("textarea"));
    const composerKeys: string[] = [];
    input.addEventListener("keydown", (event) => {
      composerKeys.push(event.key);
    });
    input.focus();

    // Cycling shows the popover while focus stays in the composer.
    act(() => cycleThinking.current?.());
    expect(screen.getByRole("dialog", { name: "Pick a model" })).toBeTruthy();
    expect(document.activeElement).toBe(input);
    expect(sentIntents(store)).toEqual([{ kind: "cycleThinkingLevel" }]);

    // Escape closes only the popover, so the composer cannot also stop a turn.
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Pick a model" })).toBeNull();
    expect(composerKeys).toEqual([]);

    // Typing in the composer closes a shortcut-opened popover.
    act(() => cycleThinking.current?.());
    expect(screen.getByRole("dialog", { name: "Pick a model" })).toBeTruthy();
    fireEvent.input(input, { target: { value: "a" } });
    expect(screen.queryByRole("dialog", { name: "Pick a model" })).toBeNull();

    // A click in the composer also closes it.
    act(() => cycleThinking.current?.());
    fireEvent.pointerDown(input);
    expect(screen.queryByRole("dialog", { name: "Pick a model" })).toBeNull();

    // Enter closes it and still reaches the composer, which sends the message.
    act(() => cycleThinking.current?.());
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.queryByRole("dialog", { name: "Pick a model" })).toBeNull();
    expect(composerKeys).toEqual(["Enter"]);
    input.remove();
  });

  test("a pointerdown outside the dock closes the model picker; on the slider it stays open", () => {
    const store = fakeStore();
    renderDockBar(MODEL_SESSION, store);

    fireEvent.click(screen.getByTitle("Thinking level"));
    expect(screen.getByRole("dialog", { name: "Pick a model" })).toBeTruthy();

    fireEvent.pointerDown(screen.getByRole("slider", { name: "Thinking level" }));
    expect(screen.getByRole("dialog", { name: "Pick a model" })).toBeTruthy();

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog", { name: "Pick a model" })).toBeNull();
  });

  test("the slider track renders one always-colored dot per step, marking the current one", () => {
    const store = fakeStore();
    const { container } = renderDockBar(MODEL_SESSION, store);

    fireEvent.click(screen.getByTitle("Thinking level"));
    const dots = Array.from(container.querySelectorAll<HTMLElement>(".omp-thinking-dot"));

    // off, low, medium (current), high — none dimmed regardless of position.
    expect(dots).toHaveLength(4);
    expect(dots.map((d) => d.dataset.current)).toEqual(["false", "false", "true", "false"]);
  });

  test("the model popover groups by provider and picking a model sends setModel", async () => {
    const store = fakeStore();
    renderDockBar(MODEL_SESSION, store);

    fireEvent.click(screen.getByText("Sonnet 5")); // the pill's shortened label
    await screen.findAllByRole("option"); // wait for the catalog fetch

    const listbox = screen.getByRole("dialog", { name: "Pick a model" });
    expect(listbox.textContent).toContain("Anthropic");
    expect(listbox.textContent).toContain("OpenAI");
    expect(listbox.textContent).toContain("Sonnet 5");
    expect(screen.getByRole("option", { checked: true }).textContent).toContain("Sonnet 5");

    const rows = screen.getAllByRole("option");
    const last = rows[rows.length - 1];
    if (!last) {
      throw new Error("no options rendered");
    }
    fireEvent.click(last); // GPT-5.6

    expect(sentIntents(store)).toEqual([
      { kind: "setModel", provider: "openai", modelId: "gpt-5.6" },
    ]);
  });

  test("moving focus off the chip closes the popover, so another area's popover cannot open beside it", () => {
    renderDockBar(PLAIN_SESSION, fakeStore(), []);
    // Stands in for a header control outside the dock.
    const headerChip = document.createElement("button");
    document.body.appendChild(headerChip);
    try {
      const chip = document.querySelector(".omp-mode-chip") as HTMLButtonElement;
      chip.focus();
      fireEvent.click(chip);

      // Shift+Tab from the first switch lands on the chip and keeps the popover open.
      act(() => chip.focus());
      expect(screen.getByRole("dialog", { name: "Modes" })).toBeTruthy();

      // Shift+Tab again leaves the chip for a control in another area.
      act(() => headerChip.focus());
      expect(screen.queryByRole("dialog", { name: "Modes" })).toBeNull();
    } finally {
      headerChip.remove();
    }
  });

  test("Escape closes the mode popover and returns focus to its chip", () => {
    renderDockBar(PLAIN_SESSION, fakeStore(), []);
    const chip = document.querySelector(".omp-mode-chip") as HTMLButtonElement;
    chip.focus();
    fireEvent.click(chip);

    // Focus moves into the popover on open, so Escape reaches it.
    const popover = screen.getByRole("dialog", { name: "Modes" });
    expect(popover.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });

    expect(screen.queryByRole("dialog", { name: "Modes" })).toBeNull();
    expect(document.activeElement).toBe(chip);
  });

  test("Escape closes the model picker while Auto disables the slider", () => {
    const store = fakeStore();
    renderDockBar(AUTO_SESSION, store);
    fireEvent.click(screen.getByTitle("Thinking level"));
    (screen.getByRole("switch", { name: "Auto" }) as HTMLElement).focus();

    fireEvent.keyDown(screen.getByRole("switch", { name: "Auto" }), { key: "Escape" });

    expect(screen.queryByRole("dialog", { name: "Pick a model" })).toBeNull();
  });

  test("model picker: Tab never picks, the highlight is exposed, and a pick refocuses the composer", async () => {
    const store = fakeStore();
    const { container } = renderDockBar(MODEL_SESSION, store);
    // The composer must live in the same conversation root as the popover.
    container.classList.add("omp-app");
    const composerInput = document.createElement("textarea");
    composerInput.className = "omp-composer-input";
    container.appendChild(composerInput);
    try {
      fireEvent.click(screen.getByText("Sonnet 5"));
      await screen.findAllByRole("option"); // wait for the catalog fetch
      const input = screen.getByRole("combobox");

      fireEvent.keyDown(input, { key: "Tab" });
      expect(sentIntents(store)).toEqual([]);

      const options = screen.getAllByRole("option");
      fireEvent.keyDown(input, { key: "ArrowDown" });
      expect(input.getAttribute("aria-activedescendant")).toBe(options[1]?.id ?? null);
      expect(options[1]?.getAttribute("aria-selected")).toBe("true");
      // The combobox follows the highlight into the other provider's listbox.
      const controlled = document.getElementById(input.getAttribute("aria-controls") ?? "");
      expect(controlled?.getAttribute("role")).toBe("listbox");
      expect(controlled?.contains(options[1] ?? null)).toBe(true);

      fireEvent.keyDown(input, { key: "Enter" });
      expect(document.activeElement).toBe(composerInput);
      expect(screen.queryByRole("dialog", { name: "Pick a model" })).toBeNull();
    } finally {
      composerInput.remove();
    }
  });

  test("collapsing a provider hides its options and the chevron toggles", async () => {
    const store = fakeStore();
    const { container } = renderDockBar(MODEL_SESSION, store);

    fireEvent.click(screen.getByText("Sonnet 5"));
    await screen.findAllByRole("option"); // wait for the catalog fetch

    const before = screen.getAllByRole("option").length;
    // The provider's filter icon carries its name too; only the group header opens and closes.
    const head = screen.getByRole("button", { name: /OpenAI/i, expanded: true });
    fireEvent.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getAllByRole("option").length).toBeLessThan(before);
    expect(
      container.querySelector(".omp-model-popover .omp-popover-chev[data-open='true']"),
    ).toBeTruthy();
  });

  test("shows full provider and model names", () => {
    const store = fakeStore();
    const longName = {
      ...MODEL_SESSION,
      model: {
        ...MODEL_SESSION.model,
        provider: "openai-codex-provider",
        name: "Qwen3 Max Thinking Long Context",
      },
    } as unknown as RpcSessionState;
    renderDockBar(longName, store);

    expect(screen.getByText("openai-codex-provider")).toBeTruthy();
    expect(screen.getByText("Qwen3 Max Thinking Long Context")).toBeTruthy();
  });
});

test("a subagent's fixed model chip reads like the main one", async () => {
  // A subagent runs a catalog model, reported as one selector with a thinking suffix.
  const store = fakeStore();
  render(
    <DockBar
      sessionState={undefined}
      isStreaming={false}
      canSend={false}
      onSend={() => {}}
      store={store as never}
      subagent={{ model: "openai/gpt-5.6:high", thinkingLevel: "high" }}
    />,
  );

  // The model takes its catalog name, and the level is a divided, labelled half of the card.
  expect(await screen.findByText("GPT-5.6")).toBeTruthy();
  const level = screen.getByTitle("Thinking level of this agent");
  expect(level.textContent).toBe("High");
  expect(level.querySelector(".omp-pill-divider")).not.toBeNull();
});

const WORK_SNAPSHOT = readySnapshot({ sessionState: settledSession({ sessionId: "dock" }) });

/**
 * Renders the dock against a real host store, as the composer does.
 *
 * @param store the host store supplying the work in flight
 * @returns the rendered dock utilities
 */
function renderWorkDock(store: HostStore) {
  return render(
    <DockBar
      sessionState={undefined}
      isStreaming={false}
      canSend={false}
      onSend={() => {}}
      store={store}
    />,
  );
}

/**
 * Builds a subagent view with an empty transcript.
 *
 * @param path the ids from the outermost open subagent to the one on screen
 * @returns the subagent view
 */
function subagentView(path: string[]) {
  return { path, available: true, entries: [], activeTools: [], senders: {} };
}

test("the container button shows only in container mode and its popover closes when the mode ends", () => {
  // A host tab shows no container button.
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: readySnapshot({ container: { isAvailable: true, isEnabled: false } }),
  });
  const view = renderWorkDock(store);
  expect(view.queryByRole("button", { name: "Running in a container" })).toBeNull();

  // A container tab shows it, and its popover lists the image.
  act(() =>
    store.handleMessage({
      kind: "snapshot",
      state: readySnapshot({
        container: {
          isAvailable: true,
          isEnabled: true,
          details: { name: "omp-test", runtime: "podman", image: "omp:latest", mounts: [] },
        },
      }),
    }),
  );
  fireEvent.click(view.getByRole("button", { name: "Running in a container" }));
  expect(view.getByRole("dialog", { name: "Container" }).textContent).toContain("omp:latest");

  // Leaving container mode removes both.
  act(() =>
    store.handleMessage({
      kind: "snapshot",
      state: readySnapshot({ container: { isAvailable: true, isEnabled: false } }),
    }),
  );
  expect(view.queryByRole("dialog", { name: "Container" })).toBeNull();
  expect(view.queryByRole("button", { name: "Running in a container" })).toBeNull();
});

test("the loop button shows while a loop is on, except in a subagent's dock", () => {
  // Render the dock for one loop state, with or without a subagent on screen.
  const store = new HostStore();
  const dock = (loop: RpcSessionState["loop"], subagent?: { agent: string }) => (
    <DockBar
      sessionState={settledSession({ loop })}
      isStreaming={false}
      canSend={false}
      onSend={() => {}}
      store={store}
      subagent={subagent}
    />
  );
  const view = render(dock({ state: "running" }));

  // The button opens the popover, and the end of the loop removes both.
  fireEvent.click(view.getByRole("button", { name: /^Loop running/ }));
  expect(view.getByRole("dialog", { name: "Loop" })).toBeTruthy();
  view.rerender(dock(null));
  expect(view.queryByRole("button", { name: /^Loop/ })).toBeNull();
  expect(view.queryByRole("dialog", { name: "Loop" })).toBeNull();

  // A new loop starts with its popover closed, and a subagent's dock hides it.
  view.rerender(dock({ state: "waiting" }));
  expect(view.getByRole("button", { name: /^Loop on/ })).toBeTruthy();
  expect(view.queryByRole("dialog", { name: "Loop" })).toBeNull();
  view.rerender(dock({ state: "waiting" }, { agent: "scout" }));
  expect(view.queryByRole("button", { name: /^Loop/ })).toBeNull();
});

test("the goal popover follows the goal of the main session, and `/goal` alone opens it", () => {
  // Render the dock for one goal, one request of the composer and an optional subagent.
  const store = new HostStore();
  const goal = (status: "active" | "complete") => ({
    enabled: status === "active",
    mode: "active" as const,
    goal: {
      id: "g",
      objective: "Fix it",
      status,
      tokensUsed: 1000,
      timeUsedSeconds: 5,
      createdAt: 1,
      updatedAt: 1,
    },
  });
  const dock = (
    state: RpcSessionState["goal"],
    {
      request = 0,
      isStreaming = false,
      subagent = undefined as { agent: string } | undefined,
      disabled = false,
    } = {},
  ) => (
    <DockBar
      sessionState={settledSession({ goal: state })}
      isStreaming={isStreaming}
      canSend={false}
      onSend={() => {}}
      store={store}
      goalRequest={request}
      disabled={disabled}
      subagent={subagent}
    />
  );
  const button = () => view.queryByRole("button", { name: /^Goal:/ });
  const view = render(dock(null));

  // Without a goal there is no button, and the request asks for an objective.
  expect(button()).toBeNull();
  view.rerender(dock(null, { request: 1 }));
  expect(view.getByRole("dialog", { name: "New goal" })).toBeTruthy();

  // While omp is disconnected the text stays, and neither the button nor the keyboard sends it.
  const intents: unknown[] = [];
  store.sendIntent = (intent) => void intents.push(intent);
  const objective = view.getByRole("textbox", { name: "Objective" }) as HTMLTextAreaElement;
  const start = view.getByRole("button", { name: "Start goal" }) as HTMLButtonElement;
  fireEvent.change(objective, { target: { value: "Fix it" } });
  expect(start.disabled).toBe(false);
  view.rerender(dock(null, { request: 1, disabled: true }));
  expect(start.disabled).toBe(true);
  fireEvent.keyDown(objective, { key: "Enter", ctrlKey: true });
  expect(intents).toEqual([]);
  expect(objective.value).toBe("Fix it");

  // The new goal closes the form and shows its button; the next request opens the goal.
  view.rerender(dock(goal("active"), { request: 1, isStreaming: true }));
  expect(view.queryByRole("dialog")).toBeNull();
  expect(button()?.getAttribute("aria-label")).toStartWith("Goal: Running.");
  view.rerender(dock(goal("active"), { request: 2 }));
  expect(button()?.getAttribute("aria-label")).toStartWith("Goal: Waiting.");
  expect(view.getByRole("dialog", { name: "Goal" })).toBeTruthy();

  // omp reports a completed goal once and never a null one, so the button goes with it.
  view.rerender(dock(goal("complete"), { request: 2 }));
  expect(button()).toBeNull();
  expect(view.queryByRole("dialog")).toBeNull();

  // A subagent's dock hides the goal.
  view.rerender(dock(goal("active"), { request: 2, subagent: { agent: "scout" } }));
  expect(button()).toBeNull();
});

test("the Loop mode switch asks the host for a loop, shows what is left and ends it", () => {
  // Render the dock with the modes popover open, for one loop state.
  const intents: unknown[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  const dock = (loop: RpcSessionState["loop"]) => (
    <DockBar
      sessionState={settledSession({ loop })}
      isStreaming={false}
      canSend={false}
      onSend={() => {}}
      store={store}
      activeModeToggles={loop ? ["loop"] : []}
    />
  );
  const view = render(dock(null));
  fireEvent.click(view.getByRole("button", { name: "Modes" }));
  const loopSwitch = () => view.getByRole("switch", { name: "Loop" });

  // omp's `/loop` can also turn a loop off, so the view asks for the state instead of sending it.
  fireEvent.click(loopSwitch());
  expect(intents).toContainEqual({ kind: "enableLoop" });
  expect(loopSwitch().getAttribute("aria-checked")).toBe("false");

  // Once omp reports the loop, the row says that it has no limit and still needs a prompt.
  view.rerender(dock({ state: "waiting" }));
  expect(loopSwitch().getAttribute("aria-checked")).toBe("true");
  expect(view.getByRole("dialog", { name: "Modes" }).textContent).toContain(
    "Needs a prompt. Limit: No limit",
  );

  // Turning it off uses the command that never turns a loop on.
  fireEvent.click(loopSwitch());
  expect(intents.at(-1)).toEqual({ kind: "prompt", text: "/loop off" });
});

test("the Todo button opens the current plan and disappears when every task completes", () => {
  // A plan with one task left is in the session state.
  const store = new HostStore();
  const session = (status: "in_progress" | "completed") =>
    settledSession({
      ...WORK_SNAPSHOT.sessionState,
      todoPhases: [
        {
          name: "Build",
          tasks: [
            { content: "Inspect source", status: "completed" },
            { content: "Implement change", status },
          ],
        },
      ],
    });
  store.handleMessage({
    kind: "snapshot",
    state: { ...WORK_SNAPSHOT, sessionState: session("in_progress") },
  });
  const view = renderWorkDock(store);

  // The popover shows the plan as the Todo card does; Escape returns to the button.
  const button = view.getByRole("button", { name: "Todo: 1 of 2 tasks done" });
  // A pointer click focuses the button in the browser, so it becomes the popover's trigger.
  button.focus();
  fireEvent.click(button);
  const dialog = view.getByRole("dialog", { name: "Todo" });
  expect(within(dialog).getByLabelText("In progress: Implement change")).toBeTruthy();
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(view.queryByRole("dialog", { name: "Todo" })).toBeNull();
  expect(document.activeElement).toBe(button);

  // Closing the last task hides the button.
  act(() =>
    store.handleMessage({
      kind: "delta",
      delta: { kind: "sessionState", value: session("completed") },
    }),
  );
  expect(view.queryByRole("button", { name: /^Todo/ })).toBeNull();
});

test("the subagents button lists live workers and follows their lifecycle, not their progress", () => {
  // One worker runs and one has finished; every message is copied as the VS Code bridge does.
  const intents: ConversationIntent[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  const deliver = (message: ConversationMessage) => store.handleMessage(structuredClone(message));
  const explore = {
    id: "Explore",
    index: 0,
    agent: "scout",
    status: "running" as const,
    modelRole: "smol",
  };
  const done = { id: "Done", index: 1, agent: "task", status: "completed" as const };
  const workers = (...value: (typeof explore | typeof done)[]) =>
    act(() => deliver({ kind: "delta", delta: { kind: "subagents", value } }));
  deliver({ kind: "snapshot", state: { ...WORK_SNAPSHOT, subagents: [explore, done] } });
  let commits = 0;
  const view = render(
    <Profiler id="dock" onRender={() => commits++}>
      <DockBar
        sessionState={undefined}
        isStreaming={false}
        canSend={false}
        onSend={() => {}}
        store={store}
      />
    </Profiler>,
  );
  commits = 0;

  // Progress of a live worker does not render the dock while its popover is closed.
  for (const lastIntent of ["one", "two", "three"]) {
    workers({ ...explore, lastIntent } as typeof explore, done);
  }
  expect(commits).toBe(0);

  // The popover replaces any other dock popover and lists only live workers, with their profile.
  fireEvent.click(view.getByRole("button", { name: "Modes" }));
  fireEvent.click(view.getByRole("button", { name: "1 active subagent" }));
  expect(view.queryByRole("dialog", { name: "Modes" })).toBeNull();
  const dialog = within(view.getByRole("dialog", { name: "Subagents" }));
  expect(dialog.queryByText("Done")).toBeNull();
  expect(dialog.getByText("Scout")).toBeTruthy();

  // Choosing All adds the finished worker.
  fireEvent.click(dialog.getByRole("radio", { name: "All" }));
  expect(dialog.getByText("Done")).toBeTruthy();

  // Clicking a row opens that subagent, and the popover closes once its conversation shows.
  fireEvent.click(dialog.getByRole("button", { name: /Explore/ }));
  expect(intents).toContainEqual({ kind: "openSubagent", id: "Explore", path: [], revision: 0 });
  expect(view.queryByRole("dialog", { name: "Subagents" })).not.toBeNull();
  for (const value of [subagentView(["Explore"]), undefined]) {
    act(() => store.handleMessage({ kind: "delta", delta: { kind: "subagentView", value } }));
    expect(view.queryByRole("dialog", { name: "Subagents" })).toBeNull();
  }

  // When every worker finishes, the button stays as a bare icon whose popover opens on every worker.
  workers({ ...explore, status: "completed" } as never, done);
  expect(view.queryByRole("button", { name: /active subagent/ })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "Subagents" }));
  const history = within(view.getByRole("dialog", { name: "Subagents" }));
  expect((history.getByRole("radio", { name: "All" }) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(history.getByRole("button", { name: /Done/ }));
  expect(intents).toContainEqual({ kind: "openSubagent", id: "Done", path: [], revision: 0 });
});

test("a subagent's dock shows its own plan and only the workers directly under it", () => {
  // Explore is open with an open plan, a direct worker, a deeper one, a prefix sibling's child and a sibling.
  const intents: ConversationIntent[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  const todoPhases = [
    {
      name: "Read",
      tasks: [
        { content: "Read header", status: "completed" as const },
        { content: "Summarise", status: "in_progress" as const },
      ],
    },
  ];
  store.handleMessage({
    kind: "snapshot",
    state: {
      ...WORK_SNAPSHOT,
      subagents: [
        { id: "Explore", index: 0, agent: "task", status: "running" },
        { id: "Explore.Deep", index: 0, agent: "scout", status: "running" },
        { id: "Explore.Deep.Leaf", index: 0, agent: "sonic", status: "pending" },
        { id: "Explore2.Child", index: 0, agent: "scout", status: "running" },
        { id: "Other", index: 1, agent: "scout", status: "running" },
      ],
      subagentView: { ...subagentView(["Explore"]), todoPhases },
    },
  });
  const view = renderWorkDock(store);

  // The plan comes from the subagent's view.
  fireEvent.click(view.getByRole("button", { name: "Todo: 1 of 2 tasks done" }));
  const plan = view.getByRole("dialog", { name: "Todo" });
  expect(within(plan).getByLabelText("In progress: Summarise")).toBeTruthy();

  // A live plan change reaches the open popover without reopening it.
  act(() =>
    store.handleMessage({
      kind: "delta",
      delta: {
        kind: "subagentTodoPhases",
        value: [
          {
            name: "Read",
            tasks: [
              { content: "Read header", status: "completed" },
              { content: "Summarise", status: "completed" },
              { content: "Report", status: "pending" },
            ],
          },
        ],
      },
    }),
  );
  expect(view.getByRole("button", { name: "Todo: 2 of 3 tasks done" })).toBeTruthy();
  expect(
    within(view.getByRole("dialog", { name: "Todo" })).getByLabelText("Completed: Summarise"),
  ).toBeTruthy();

  // The workers button counts direct children only and replaces the plan popover.
  fireEvent.click(view.getByRole("button", { name: "1 active subagent" }));
  expect(view.queryByRole("dialog", { name: "Todo" })).toBeNull();
  const workers = within(view.getByRole("dialog", { name: "Subagents" }));
  expect(workers.getByText("Deep")).toBeTruthy();
  expect(workers.queryByText("Leaf")).toBeNull();
  expect(workers.queryByText("Child")).toBeNull();
  expect(workers.queryByText("Other")).toBeNull();

  // A row opens that direct worker by its full id.
  fireEvent.click(workers.getByRole("button", { name: /Deep/ }));
  expect(intents).toContainEqual({
    kind: "openSubagent",
    id: "Explore.Deep",
    path: ["Explore"],
    revision: 0,
  });
});

test("the main dock lists top-level workers only, and a finished parent hides its live child", () => {
  // A running top-level worker has a live child; a finished one has a live child and a grandchild.
  const intents: ConversationIntent[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  store.handleMessage({
    kind: "snapshot",
    state: {
      ...WORK_SNAPSHOT,
      subagents: [
        { id: "Explore", index: 0, agent: "task", status: "running" },
        { id: "Explore.Deep", index: 0, agent: "scout", status: "running" },
        { id: "Explore2", index: 1, agent: "task", status: "completed" },
        { id: "Explore2.Child", index: 0, agent: "scout", status: "running" },
        { id: "Explore2.Child.Leaf", index: 0, agent: "sonic", status: "pending" },
      ],
    },
  });
  const view = renderWorkDock(store);

  // Only the running top-level worker counts.
  fireEvent.click(view.getByRole("button", { name: "1 active subagent" }));
  const workers = within(view.getByRole("dialog", { name: "Subagents" }));
  expect(workers.getByRole("button", { name: /Explore/ })).toBeTruthy();
  expect(workers.queryByText("Deep")).toBeNull();
  expect(workers.queryByText("Child")).toBeNull();
  expect(workers.queryByText("Leaf")).toBeNull();

  // Its row opens it by id.
  fireEvent.click(workers.getByRole("button", { name: /Explore/ }));
  expect(intents).toContainEqual({ kind: "openSubagent", id: "Explore", path: [], revision: 0 });

  // Once the last direct worker finishes, deeper workers cannot bring the count back.
  act(() =>
    store.handleMessage({
      kind: "delta",
      delta: {
        kind: "subagents",
        value: store
          .getSnapshot()!
          .subagents.map((worker) =>
            worker.id === "Explore" ? { ...worker, status: "completed" } : worker,
          ),
      },
    }),
  );
  expect(view.queryByRole("button", { name: /active subagent/ })).toBeNull();
  expect(view.getByRole("button", { name: "Subagents" })).toBeTruthy();
});

test("a subagent's dock counts no workers when only a finished direct child has live descendants", () => {
  // Explore's direct child is completed while its own child still runs.
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: {
      ...WORK_SNAPSHOT,
      subagents: [
        { id: "Explore", index: 0, agent: "task", status: "running" },
        { id: "Explore.Deep", index: 0, agent: "scout", status: "completed" },
        { id: "Explore.Deep.Leaf", index: 0, agent: "sonic", status: "running" },
      ],
      subagentView: subagentView(["Explore"]),
    },
  });
  const view = renderWorkDock(store);

  // The hidden descendant is not offered.
  expect(view.queryByRole("button", { name: /active subagent/ })).toBeNull();
});

test("switching conversation closes the open workers popover", () => {
  // Explore and Other each have a live child; Explore is open with its workers popover.
  const store = new HostStore();
  const subagents = [
    { id: "Explore", index: 0, agent: "task", status: "running" as const },
    { id: "Explore.Deep", index: 0, agent: "scout", status: "running" as const },
    { id: "Other", index: 1, agent: "task", status: "running" as const },
    { id: "Other.Deep", index: 0, agent: "scout", status: "running" as const },
  ];
  store.handleMessage({
    kind: "snapshot",
    state: { ...WORK_SNAPSHOT, subagents, subagentView: subagentView(["Explore"]) },
  });
  const view = renderWorkDock(store);
  fireEvent.click(view.getByRole("button", { name: "1 active subagent" }));
  expect(view.getByRole("dialog", { name: "Subagents" })).toBeTruthy();

  // Opening a sibling subagent closes it, though an equivalent button is still there.
  act(() =>
    store.handleMessage({
      kind: "snapshot",
      state: { ...WORK_SNAPSHOT, subagents, subagentView: subagentView(["Other"]) },
    }),
  );
  expect(view.getByRole("button", { name: "1 active subagent" })).toBeTruthy();
  expect(view.queryByRole("dialog", { name: "Subagents" })).toBeNull();
});

test("the skills button appears only with skills, sits before Todo, and opens a skill", () => {
  // Without skills there is no button.
  const intents: ConversationIntent[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  store.handleMessage({ kind: "snapshot", state: WORK_SNAPSHOT });
  const view = renderWorkDock(store);
  expect(view.queryByRole("button", { name: /^Skills in context/ })).toBeNull();

  // Skills and an open plan show both buttons, skills first.
  const plan = settledSession({
    ...WORK_SNAPSHOT.sessionState,
    todoPhases: [{ name: "Build", tasks: [{ content: "Implement", status: "in_progress" }] }],
  });
  act(() =>
    store.handleMessage({
      kind: "snapshot",
      state: { ...WORK_SNAPSHOT, sessionState: plan, skills: ["alpha", "beta"] },
    }),
  );
  const button = view.getByRole("button", { name: "Skills in context: 2" });
  expect(button.textContent).toContain("2");
  const todo = view.getByRole("button", { name: /^Todo/ });
  expect(button.compareDocumentPosition(todo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  // The popover lists the names in order; a row asks the host to open that skill.
  fireEvent.click(button);
  const dialog = within(view.getByRole("dialog", { name: "Skills in context" }));
  expect(dialog.getAllByRole("button").map((row) => row.textContent)).toEqual(["alpha", "beta"]);
  fireEvent.click(dialog.getByRole("button", { name: "beta" }));
  expect(intents).toContainEqual({ kind: "openSkill", name: "beta", path: [] });
  expect(view.queryByRole("dialog", { name: "Skills in context" })).toBeNull();
});

test("a subagent's dock shows its own skills and opens them on its path", () => {
  // The main session and the open subagent load different skills.
  const intents: ConversationIntent[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  store.handleMessage({
    kind: "snapshot",
    state: {
      ...WORK_SNAPSHOT,
      skills: ["main-skill"],
      subagentView: { ...subagentView(["Explore"]), skills: ["sub-skill"] },
    },
  });
  const view = renderWorkDock(store);

  // Only the subagent's skill is listed, and the row carries the view path.
  fireEvent.click(view.getByRole("button", { name: "Skills in context: 1" }));
  const dialog = within(view.getByRole("dialog", { name: "Skills in context" }));
  expect(dialog.queryByText("main-skill")).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: "sub-skill" }));
  expect(intents).toContainEqual({ kind: "openSkill", name: "sub-skill", path: ["Explore"] });
});

describe("DockBar translations", () => {
  // Every case installs a pseudo bundle and drops it again, so the rest of the file reads English.
  afterEach(() => {
    delete window.__OMP_L10N__;
    l10n.config({ contents: {} });
  });

  test("sends the display language's label for the send button", () => {
    // The host injects the bundle before the page bundle runs; the page installs it.
    window.__OMP_L10N__ = { bundle: { "Send message": "Invia messaggio" } };
    configureWebviewL10n();
    const store = fakeStore();
    const view = renderDockBar(PLAIN_SESSION, store);

    expect(view.getByRole("button", { name: "Invia messaggio" })).toBeTruthy();
  });

  test("translates the attach button and the mode chip, keeping the key name as an argument", () => {
    // The same bundle the host would inject for this display language.
    window.__OMP_L10N__ = {
      bundle: {
        "Send message ({0})": "Invia messaggio: {0}",
        "Attach files": "Allega file",
        Advisor: "Consulente",
      },
    };
    configureWebviewL10n();
    const view = renderDockBar(PLAIN_SESSION, fakeStore(), ["advisor"]);

    // The key name stays English, as an argument, so a language can move it around.
    expect(view.getByTitle("Invia messaggio: Enter")).toBeTruthy();
    expect(view.getByRole("button", { name: "Allega file" })).toBeTruthy();
    // The mode chip names the active toggle from the translated catalog.
    expect(view.getByRole("button", { name: "Consulente" })).toBeTruthy();
  });
});

test("the side-questions button counts the main session's topics, shows activity and opens the picker", () => {
  // Without topics there is no button.
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: WORK_SNAPSHOT });
  const picks: string[] = [];
  const view = render(
    <DockBar
      sessionState={undefined}
      isStreaming={false}
      canSend={false}
      onSend={() => {}}
      store={store}
      onPickSideQuestion={(recordId) => picks.push(recordId)}
    />,
  );
  expect(view.queryByRole("button", { name: /side question/ })).toBeNull();

  // Two topics, one answering, show their count and the activity, after the workers button.
  const topics = [btwTopic({ id: "t2", status: "running" }), btwTopic({ id: "t1" })];
  act(() =>
    store.handleMessage({
      kind: "snapshot",
      state: {
        ...WORK_SNAPSHOT,
        btwTopics: topics,
        subagents: [{ id: "Explore", index: 0, agent: "task", status: "running" }],
      },
    }),
  );
  const button = view.getByRole("button", { name: "2 side questions, one answering" });
  expect(button.textContent).toBe("2");
  expect(button.querySelector(".codicon-modifier-spin")).not.toBeNull();
  const workers = view.getByRole("button", { name: "1 active subagent" });
  expect(workers.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  // The button opens its own picker, which lists the topics and closes on a pick.
  fireEvent.click(button);
  expect(button.getAttribute("aria-expanded")).toBe("true");
  const options = view.getAllByRole("option");
  expect(options).toHaveLength(2);
  fireEvent.click(options[1]!);
  expect(picks).toEqual(["t1"]);
  expect(view.queryByRole("dialog", { name: "Side questions" })).toBeNull();

  // A finished topic set stops the activity; a subagent's view hides the button.
  act(() =>
    store.handleMessage({
      kind: "snapshot",
      state: { ...WORK_SNAPSHOT, btwTopics: [btwTopic()] },
    }),
  );
  expect(
    view.getByRole("button", { name: "1 side question" }).querySelector(".codicon-modifier-spin"),
  ).toBeNull();
  act(() =>
    store.handleMessage({
      kind: "snapshot",
      state: { ...WORK_SNAPSHOT, btwTopics: [btwTopic()], subagentView: subagentView(["Explore"]) },
    }),
  );
  expect(view.queryByRole("button", { name: /side question/ })).toBeNull();
});

test("the composer's request opens the topic picker without a topic, and another dock control replaces it", () => {
  // The session has no topic, so there is no button.
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: WORK_SNAPSHOT });
  const dock = (request: number) => (
    <DockBar
      sessionState={undefined}
      isStreaming={false}
      canSend={false}
      onSend={() => {}}
      store={store}
      sideQuestionPickerRequest={request}
    />
  );
  const view = render(dock(0));
  expect(view.queryByRole("dialog", { name: "Side questions" })).toBeNull();

  // `/btw` alone bumps the request, which opens the empty picker.
  view.rerender(dock(1));
  expect(view.getByRole("dialog", { name: "Side questions" }).textContent).toContain(
    "No side questions yet.",
  );

  // The dock keeps one popover open, so the model picker replaces the topic picker.
  const model = view.getByRole("button", { name: "Pick a model" });
  fireEvent.pointerDown(model);
  fireEvent.click(model);
  expect(view.queryByRole("dialog", { name: "Side questions" })).toBeNull();
  expect(view.getByRole("dialog", { name: "Pick a model" })).toBeTruthy();
});

test("an open topic's dock stops its running answer instead of the main turn", () => {
  // The main turn and the open topic's answer both run.
  const store = fakeStore();
  let stops = 0;
  const view = render(
    <DockBar
      sessionState={undefined}
      isStreaming
      canSend={false}
      onSend={() => {}}
      store={store as never}
      sideQuestion={{ isRunning: true, onStop: () => stops++ }}
    />,
  );

  // Only the side question's Stop shows, and it leaves the main turn alone.
  expect(view.queryByRole("button", { name: "Stop generating" })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "Stop the side question" }));
  expect(stops).toBe(1);
  expect(store.sentIntents).toEqual([]);

  // A finished topic shows Send.
  view.rerender(
    <DockBar
      sessionState={undefined}
      isStreaming
      canSend
      onSend={() => {}}
      store={store as never}
      sideQuestion={{ isRunning: false, onStop: () => stops++ }}
    />,
  );
  expect(view.getByRole("button", { name: "Send message" })).toBeTruthy();
  expect(view.queryByRole("button", { name: /^Stop/ })).toBeNull();
});

test("extension statuses sit between the controls while they fit and move below when they do not", () => {
  // Lay out entries at 10 px per character and give the free space a width the test controls.
  const original = {
    observer: globalThis.ResizeObserver,
    rect: Element.prototype.getBoundingClientRect,
    clientWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth"),
  };
  let resized = () => {};
  let freeWidth = 100;
  globalThis.ResizeObserver = class {
    constructor(callback: () => void) {
      resized = callback;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const siblings = [...(this.parentElement?.children ?? [])];
    const left = siblings
      .slice(0, siblings.indexOf(this))
      .reduce((sum, entry) => sum + (entry.textContent?.length ?? 0) * 10, 0);
    const width = (this.textContent?.length ?? 0) * 10;
    return { left, right: left + width, width } as DOMRect;
  };
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("omp-dock-spacer") ? freeWidth : 0;
    },
  });

  try {
    // Two entries of 40 px fit the 100 px of free space between the controls.
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: { ...WORK_SNAPSHOT, statusLine: ["FULL", "mode"] },
    });
    const view = render(
      <DockBar
        sessionState={undefined}
        isStreaming={false}
        canSend={false}
        onSend={() => {}}
        store={store}
        showStatusLine
      />,
    );
    const line = () => view.container.querySelector(".omp-status-line");
    expect(line()?.parentElement?.classList.contains("omp-dock-spacer")).toBe(true);

    // Controls take the room, so the line moves to its own row below them.
    freeWidth = 79;
    act(() => resized());
    expect(line()?.classList.contains("omp-status-line-below")).toBe(true);

    // Room comes back, so the line returns between the controls.
    freeWidth = 80;
    act(() => resized());
    expect(line()?.parentElement?.classList.contains("omp-dock-spacer")).toBe(true);
  } finally {
    globalThis.ResizeObserver = original.observer;
    Element.prototype.getBoundingClientRect = original.rect;
    if (original.clientWidth) {
      Object.defineProperty(HTMLElement.prototype, "clientWidth", original.clientWidth);
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
    }
  }
});

test("the token rate shows during a turn, but not while omp is paused", () => {
  // The turn stays open during a pause, so omp keeps reporting the rate of the last reply.
  const store = new HostStore();
  const dock = (paused: boolean) => (
    <DockBar
      sessionState={settledSession({ isStreaming: true, tokensPerSecond: 42, paused })}
      isStreaming
      canSend={false}
      onSend={() => {}}
      store={store}
    />
  );

  const view = render(dock(false));
  expect(screen.queryByText("42 tok/s")).not.toBeNull();
  view.rerender(dock(true));
  expect(screen.queryByText("42 tok/s")).toBeNull();
  view.rerender(dock(false));
  expect(screen.queryByText("42 tok/s")).not.toBeNull();
});
