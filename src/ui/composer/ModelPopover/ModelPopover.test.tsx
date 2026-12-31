// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { model } from "../../../../test/fixtures/webview";
import type { ModelSummary } from "../../../protocol/webview-messages";
import { ModelPopover } from "./ModelPopover";

// happy-dom globals are registered via the preloader (see Composer.test.tsx).

function fakeStore(models: ModelSummary[]) {
  const sentIntents: unknown[] = [];

  return {
    sentIntents,
    sendIntent: (intent: unknown) => {
      sentIntents.push(intent);
    },
    requestModels: async () => models,
    requestThinkingLevel: undefined,
    setThinkingLevel: undefined,
  };
}

const MODELS: ModelSummary[] = Array.from({ length: 12 }, (_, i) => ({
  id: `m${i}`,
  name: `Model ${i}`,
  provider: "p",
  contextWindow: 1000,
})) as unknown as ModelSummary[];

describe("ModelPopover", () => {
  test("while loading, the search announces no open list and the status is read aloud", () => {
    render(
      <ModelPopover
        sessionState={undefined}
        store={{ ...fakeStore(MODELS), requestModels: () => new Promise(() => {}) } as never}
        onClose={() => {}}
      />,
    );

    const input = screen.getByRole("combobox");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(input.hasAttribute("aria-controls")).toBe(false);
    expect(screen.getByRole("status").textContent).toBe("Loading models…");
  });

  test("arrow keys scroll the selected row into view", async () => {
    let scrolls = 0;
    const proto = Element.prototype as unknown as { scrollIntoView?: () => void };
    const original = proto.scrollIntoView;
    proto.scrollIntoView = () => {
      scrolls += 1;
    };
    try {
      render(
        <ModelPopover
          sessionState={undefined}
          store={fakeStore(MODELS) as never}
          onClose={() => {}}
        />,
      );
      await act(async () => {});

      const input = screen.getByRole("combobox") as HTMLInputElement;
      fireEvent.keyDown(input, { key: "ArrowDown" });

      expect(scrolls).toBeGreaterThanOrEqual(1);
    } finally {
      if (original) {
        proto.scrollIntoView = original;
      } else {
        delete proto.scrollIntoView;
      }
    }
  });

  test("shows a failure when an active model request is cancelled", async () => {
    render(
      <ModelPopover
        sessionState={undefined}
        store={
          {
            sendIntent: () => {},
            requestModels: () =>
              Promise.reject(new DOMException("Host request was cancelled.", "AbortError")),
          } as never
        }
        onClose={() => {}}
      />,
    );

    await act(async () => {});

    expect(screen.getByText("Couldn’t load models.")).toBeTruthy();
  });

  test("Enter picks the top-ranked visible model rather than the first catalog entry", async () => {
    const store = fakeStore([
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
        provider: "anthropic",
        contextWindow: null,
        reasoning: false,
        cost: { input: 0, output: 0 },
      },
    ]);
    render(<ModelPopover sessionState={undefined} store={store as never} onClose={() => {}} />);
    await act(async () => {});

    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "gpt-5.3" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(store.sentIntents).toEqual([
      { kind: "setModel", provider: "anthropic", modelId: "gpt-5.3" },
    ]);
  });

  test("provider icons filter the list, add up, and show every model again when all are off", async () => {
    const store = fakeStore([
      model("a1", "Alpha One", "anthropic"),
      model("o1", "Omega One", "openai"),
      model("o2", "Omega Two", "openai"),
      model("x1", "Extra One", "custom"),
    ]);
    render(<ModelPopover sessionState={undefined} store={store as never} onClose={() => {}} />);
    await act(async () => {});
    const names = () => screen.getAllByRole("option").map((row) => row.textContent);
    const icon = (name: string) => screen.getByRole("button", { name: `Show ${name} models` });

    // One provider, then a second one next to it.
    fireEvent.click(icon("OpenAI"));
    expect(names()).toEqual(["Omega One", "Omega Two"]);
    expect(icon("OpenAI").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(icon("custom"));
    expect(names()).toEqual(["Omega One", "Omega Two", "Extra One"]);

    // The search narrows the filtered list, and Enter picks from what is left.
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "one" } });
    expect(names()).toEqual(["Omega One", "Extra One"]);

    // Only providers with a match keep their icon, and a hidden one does not filter.
    fireEvent.change(input, { target: { value: "alpha" } });
    expect(screen.queryByRole("button", { name: "Show OpenAI models" })).toBeNull();
    expect(icon("Anthropic").getAttribute("aria-pressed")).toBe("false");
    expect(names()).toEqual(["Alpha One"]);
    fireEvent.change(input, { target: { value: "" } });

    // A second click turns a provider off; with none on, all models are back.
    fireEvent.click(icon("OpenAI"));
    expect(names()).toEqual(["Extra One"]);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "setModel", provider: "custom", modelId: "x1" }]);
    fireEvent.click(icon("custom"));
    expect(names()).toHaveLength(4);
  });

  test("two providers with one name show their ids, on the icons and the headers", async () => {
    const store = fakeStore([
      model("a1", "Alpha One", "anthropic"),
      model("o1", "Omega One", "openai"),
      model("o2", "Omega Two", "openai-codex"),
    ]);
    render(<ModelPopover sessionState={undefined} store={store as never} onClose={() => {}} />);
    await act(async () => {});

    for (const name of ["Anthropic", "openai", "openai-codex"]) {
      expect(screen.getByRole("button", { name: `Show ${name} models` })).toBeTruthy();
      expect(screen.getByRole("listbox", { name: `${name} models` })).toBeTruthy();
    }
  });

  test("a search typed before the models arrive does not make the filtered list short", async () => {
    // The page has no layout here, so each row counts as 10 pixels.
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!;
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return this.querySelectorAll("[role=option]").length * 10;
      },
    });
    try {
      const store = fakeStore([
        model("a1", "Alpha One", "anthropic"),
        model("o1", "Omega One", "openai"),
        model("o2", "Omega Two", "openai"),
      ]);
      render(<ModelPopover sessionState={undefined} store={store as never} onClose={() => {}} />);
      const input = screen.getByRole("combobox");
      fireEvent.change(input, { target: { value: "alpha" } });
      await act(async () => {});

      // With the search cleared, the filter holds the height of all three rows, not of the one.
      fireEvent.change(input, { target: { value: "" } });
      fireEvent.click(screen.getByRole("button", { name: "Show OpenAI models" }));
      const list = document.querySelector<HTMLElement>(".omp-model-popover-list")!;
      expect(list.style.getPropertyValue("--omp-held-height")).toBe("30px");
    } finally {
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", original);
    }
  });

  test("opens on the current model, and the slider sets its level at once", async () => {
    const levels = ["off", "auto", "low", "high"];
    const store = fakeStore([
      { ...model("a", "Alpha", "p"), thinkingLevels: levels },
      { ...model("b", "Beta", "p"), thinkingLevels: levels },
    ]);
    const sessionState = {
      model: model("b", "Beta", "p"),
      thinkingLevels: levels,
      thinkingLevel: "low",
    };
    let closed = 0;
    render(
      <ModelPopover
        sessionState={sessionState as never}
        store={store as never}
        onClose={() => closed++}
      />,
    );
    await act(async () => {});
    const highlighted = () => screen.getByRole("option", { selected: true }).textContent;
    expect(highlighted()).toBe("Beta");

    // The mouse passing over a row on its way to the slider keeps the slider's model.
    fireEvent.mouseMove(screen.getAllByRole("option")[0]!);
    expect(highlighted()).toBe("Beta");

    // The arrows step from Low to High and stop at the end.
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "ArrowRight" });
    fireEvent.keyDown(input, { key: "ArrowRight" });
    expect(store.sentIntents).toEqual([{ kind: "setThinkingLevel", level: "high" }]);

    // While searching they belong to the text.
    fireEvent.change(input, { target: { value: "beta" } });
    fireEvent.keyDown(input, { key: "ArrowLeft" });
    expect(store.sentIntents).toHaveLength(1);

    // Enter on the current model, from the search or the slider, only closes the picker.
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("slider", { name: "Thinking level" }), { key: "Enter" });
    expect(closed).toBe(2);
    expect(store.sentIntents).toEqual([{ kind: "setThinkingLevel", level: "high" }]);
  });

  test("a level chosen for another model is sent only when that model is picked", async () => {
    const store = fakeStore([
      { ...model("a", "Alpha", "p"), thinkingLevels: ["off", "auto", "low"] },
      {
        ...model("b", "Beta", "p"),
        thinkingLevels: ["auto", "medium", "high"],
        thinkingLevel: "medium",
      },
      model("c", "Gamma", "p"),
    ]);
    const sessionState = {
      model: model("a", "Alpha", "p"),
      thinkingLevels: ["off", "auto", "low"],
      thinkingLevel: "low",
    };
    render(
      <ModelPopover
        sessionState={sessionState as never}
        store={store as never}
        onClose={() => {}}
      />,
    );
    await act(async () => {});
    const input = screen.getByRole("combobox");
    const slider = () => screen.getByRole("slider", { name: "Thinking level" }) as HTMLInputElement;

    // Beta has no Low, so its slider starts at the level omp maps the session's one to.
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(slider().getAttribute("aria-valuetext")).toBe("Medium");
    fireEvent.keyDown(input, { key: "ArrowRight" });
    expect(slider().getAttribute("aria-valuetext")).toBe("High");

    // Gamma cannot think. Back on Beta the choice is still there, and nothing was sent.
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(slider().disabled).toBe(true);
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(slider().getAttribute("aria-valuetext")).toBe("High");
    expect(store.sentIntents).toEqual([]);

    fireEvent.keyDown(slider(), { key: "Enter" });
    expect(store.sentIntents).toEqual([
      { kind: "setModel", provider: "p", modelId: "b", thinkingLevel: "high" },
    ]);
  });

  test("a single provider has its icon too", async () => {
    render(
      <ModelPopover
        sessionState={undefined}
        store={fakeStore(MODELS) as never}
        onClose={() => {}}
      />,
    );
    await act(async () => {});

    expect(screen.getByRole("button", { name: "Show p models" })).toBeTruthy();
  });

  test("shows omp's roles next to the model that holds them, also when it chose them itself", async () => {
    // Two providers serve the same model id, and only one of them holds roles.
    const store = fakeStore([
      model("m1", "Model 1", "anthropic"),
      {
        ...model("m1", "Model 1", "openai"),
        roles: [
          { role: "default", label: "default" },
          { role: "slow", label: "slow", auto: true },
        ],
      },
    ]);
    render(<ModelPopover sessionState={undefined} store={store as never} onClose={() => {}} />);
    await act(async () => {});

    const [plain, held] = screen.getAllByRole("option");
    expect(plain!.querySelector(".omp-role-chip")).toBeNull();
    const chips = [...held!.querySelectorAll<HTMLElement>(".omp-role-chip")];
    expect(chips.map((chip) => [chip.textContent, chip.dataset.auto])).toEqual([
      ["default", "false"],
      ["slow", "true"],
    ]);
  });

  test("Enter that accepts an IME candidate does not pick a model, and Escape does not close", async () => {
    // Render a picker with one model and track closing.
    const store = fakeStore([model("m1", "Model 1", "anthropic")]);
    let closed = 0;
    render(
      <ModelPopover sessionState={undefined} store={store as never} onClose={() => closed++} />,
    );
    await act(async () => {});
    const input = screen.getByRole("combobox");

    // Composing keys are left to the IME.
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Escape", isComposing: true });
    expect(store.sentIntents).toEqual([]);
    expect(closed).toBe(0);

    // The next Enter picks the model.
    fireEvent.keyDown(input, { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "setModel", provider: "anthropic", modelId: "m1" }]);
  });
});
