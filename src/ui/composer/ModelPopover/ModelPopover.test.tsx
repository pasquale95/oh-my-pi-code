// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { settledSession } from "../../../../test/fixtures/host-state";
import { model } from "../../../../test/fixtures/webview";
import type { RpcSessionState } from "../../../protocol/omp";
import type { ModelSummary } from "../../../protocol/webview-messages";
import { ModelPopover } from "./ModelPopover";

/**
 * Builds a session state carrying the presets omp reports in `get_state`.
 *
 * @param names preset names omp reports
 * @param active the active preset, or `null`
 * @returns a session state with `modelPresets` set
 */
function presetsState(names: string[], active: string | null = null): RpcSessionState {
  return settledSession({ modelPresets: { names, active } });
}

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
  test("an older CLI without modelPresets still supports ordinary model selection", async () => {
    const session = settledSession();
    Reflect.deleteProperty(session, "modelPresets");
    const store = fakeStore([model("m1", "Model 1", "anthropic")]);
    render(<ModelPopover sessionState={session} store={store as never} onClose={() => {}} />);
    await screen.findByRole("option");
    expect(screen.queryByText("Model presets")).toBeNull();
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "setModel", provider: "anthropic", modelId: "m1" }]);
  });

  test("presets come first, the list opens on the current model, and the arrow keys reach both", async () => {
    const store = fakeStore(MODELS);
    render(
      <ModelPopover
        sessionState={{ ...presetsState(["local", "cloud"]), model: MODELS[1] as never }}
        store={store as never}
        onClose={() => {}}
      />,
    );
    await screen.findByText("Model 1");
    const search = screen.getByRole("combobox");
    const options = screen.getAllByRole("option");
    expect(options.slice(0, 2).map((row) => row.textContent)).toEqual(["local", "cloud"]);
    expect(search.getAttribute("aria-activedescendant")).toBe(options[3]!.id);
    expect(options[3]?.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(search, { key: "ArrowUp" });
    fireEvent.keyDown(search, { key: "ArrowUp" });
    expect(search.getAttribute("aria-activedescendant")).toBe(options[1]!.id);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "setModelPreset", preset: "cloud" }]);
  });

  test("search and Enter switch a saved preset", async () => {
    const store = fakeStore(MODELS);
    render(
      <ModelPopover
        sessionState={presetsState(["local-1"])}
        store={store as never}
        onClose={() => {}}
      />,
    );
    await screen.findByText("Model 0");
    const search = screen.getByRole("combobox");
    fireEvent.change(search, { target: { value: "LOCAL" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "setModelPreset", preset: "local-1" }]);
  });

  test("a search starts on a preset only once the models loaded or failed to", async () => {
    const { promise, reject } = Promise.withResolvers<ModelSummary[]>();
    const store = { ...fakeStore([]), requestModels: () => promise };
    render(
      <ModelPopover
        sessionState={presetsState(["cloud"])}
        store={store as never}
        onClose={() => {}}
      />,
    );
    const search = screen.getByRole("combobox");
    fireEvent.change(search, { target: { value: "cl" } });
    expect(screen.getByRole("option").textContent).toBe("cloud");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(store.sentIntents).toEqual([]);

    await act(async () => reject(new Error("offline")));
    fireEvent.keyDown(search, { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "setModelPreset", preset: "cloud" }]);
  });

  test("a search of only spaces keeps the highlight on what is in use", async () => {
    render(
      <ModelPopover
        sessionState={{ ...presetsState(["cloud", "local"], "local"), model: MODELS[1] as never }}
        store={fakeStore(MODELS) as never}
        onClose={() => {}}
      />,
    );
    await screen.findByText("Model 1");
    const highlighted = () => screen.getByRole("option", { selected: true }).textContent;
    fireEvent.change(screen.getByRole("combobox"), { target: { value: " " } });
    expect(highlighted()).toContain("Model 1");
    fireEvent.click(screen.getByRole("button", { name: "Show Model presets" }));
    expect(highlighted()).toBe("local");
  });

  test("Enter on the slider does not switch to a highlighted preset", async () => {
    const store = fakeStore(MODELS);
    render(
      <ModelPopover
        sessionState={{ ...presetsState(["cloud"]), model: MODELS[0] as never }}
        store={store as never}
        onClose={() => {}}
      />,
    );
    await screen.findByText("Model 0");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowUp" });
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("cloud");
    fireEvent.keyDown(screen.getByRole("slider"), { key: "Enter" });
    expect(store.sentIntents).toEqual([]);
  });

  test("a search that matches both starts on the model, not on the preset above it", async () => {
    const store = fakeStore([model("gpt", "GPT", "openai")]);
    render(
      <ModelPopover
        sessionState={presetsState(["gpt-team"])}
        store={store as never}
        onClose={() => {}}
      />,
    );
    await screen.findByText("GPT");
    const search = screen.getByRole("combobox");
    fireEvent.change(search, { target: { value: "gpt" } });
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[0]!.textContent).toBe("gpt-team");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "setModel", provider: "openai", modelId: "gpt" }]);
  });

  test("the presets icon shows only presets, starting on the active one", async () => {
    const store = fakeStore(MODELS);
    render(
      <ModelPopover
        sessionState={presetsState(["cloud", "local"], "local")}
        store={store as never}
        onClose={() => {}}
      />,
    );
    await screen.findByText("Model 0");
    const icon = screen.getByRole("button", { name: "Show Model presets" });
    expect(icon.querySelector(".codicon-layers")).toBeTruthy();
    fireEvent.click(icon);
    expect(screen.getAllByRole("option").map((row) => row.textContent)).toEqual(["cloud", "local"]);
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("local");

    // Next to a provider, both show and the list starts on a model again.
    fireEvent.click(screen.getByRole("button", { name: "Show p models" }));
    expect(screen.getByRole("option", { selected: true }).textContent).toContain("Model 0");

    // Collapsed, the presets keep their header but no row.
    fireEvent.click(screen.getByRole("button", { name: "Model presets" }));
    expect(screen.queryByText("cloud")).toBeNull();
  });

  test("without presets there is no icon for them", async () => {
    render(
      <ModelPopover
        sessionState={presetsState([])}
        store={fakeStore(MODELS) as never}
        onClose={() => {}}
      />,
    );
    await screen.findByText("Model 0");
    expect(screen.queryByRole("button", { name: "Show Model presets" })).toBeNull();
  });

  test("a provider filter hides the presets", async () => {
    const store = fakeStore(MODELS);
    render(
      <ModelPopover
        sessionState={presetsState(["local"])}
        store={store as never}
        onClose={() => {}}
      />,
    );
    await screen.findByText("Model 0");
    fireEvent.click(screen.getByRole("button", { name: "Show p models" }));
    expect(screen.queryByText("local")).toBeNull();
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "setModel", provider: "p", modelId: "m0" }]);
  });

  test("an arrow key pressed before anything is listed does not lose the highlight", async () => {
    const store = fakeStore(MODELS);
    render(<ModelPopover sessionState={undefined} store={store as never} onClose={() => {}} />);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowUp" });
    await act(async () => {});
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "setModel", provider: "p", modelId: "m0" }]);
  });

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

  test("while the models load, Enter switches a preset only after the arrow keys reach it", async () => {
    const store = fakeStore(MODELS);
    render(
      <ModelPopover
        sessionState={presetsState(["local", "cloud"], "cloud")}
        store={{ ...store, requestModels: () => new Promise(() => {}) } as never}
        onClose={() => {}}
      />,
    );

    const options = screen.getAllByRole("option");
    expect(options.map((row) => row.textContent)).toEqual(["local", "cloud"]);
    expect(options[1]?.getAttribute("aria-checked")).toBe("true");
    const search = screen.getByRole("combobox");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(store.sentIntents).toEqual([]);
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "setModelPreset", preset: "local" }]);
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

  test("presets stay visible and selectable when model discovery fails", async () => {
    const store = fakeStore(MODELS);
    render(
      <ModelPopover
        sessionState={presetsState(["local", "cloud"], "cloud")}
        store={
          {
            ...store,
            requestModels: () => Promise.reject(new Error("Host request was cancelled.")),
          } as never
        }
        onClose={() => {}}
      />,
    );

    await act(async () => {});

    const options = screen.getAllByRole("option");
    expect(options.map((row) => row.textContent)).toEqual(["local", "cloud"]);
    expect(screen.getByRole("status").textContent).toBe("Couldn’t load models.");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "setModelPreset", preset: "local" }]);
  });

  test("Enter cannot pick a model hidden in a collapsed group", async () => {
    const store = fakeStore([
      { id: "m1", name: "Model 1", provider: "p", contextWindow: 1000 },
    ] as unknown as ModelSummary[]);
    render(
      <ModelPopover
        sessionState={presetsState(["local"])}
        store={store as never}
        onClose={() => {}}
      />,
    );
    await act(async () => {});

    fireEvent.click(screen.getByRole("button", { name: "p" }));
    expect(screen.getAllByRole("option").map((row) => row.textContent)).toEqual(["local"]);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "setModelPreset", preset: "local" }]);
  });

  test("collapsing the group of the highlighted model does not move the highlight to a preset", async () => {
    const store = fakeStore(MODELS);
    render(
      <ModelPopover
        sessionState={presetsState(["local", "cloud"])}
        store={store as never}
        onClose={() => {}}
      />,
    );
    await screen.findByText("Model 0");
    const search = screen.getByRole("combobox");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("button", { name: "p" }));
    expect(screen.queryByRole("option", { selected: true })).toBeNull();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(store.sentIntents).toEqual([]);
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
