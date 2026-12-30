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
    fireEvent.click(icon("Openai"));
    expect(names()).toEqual(["Omega One", "Omega Two"]);
    expect(icon("Openai").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(icon("Custom"));
    expect(names()).toEqual(["Omega One", "Omega Two", "Extra One"]);

    // The search narrows the filtered list, and Enter picks from what is left.
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "one" } });
    expect(names()).toEqual(["Omega One", "Extra One"]);
    fireEvent.change(input, { target: { value: "" } });

    // A second click turns a provider off; with none on, all models are back.
    fireEvent.click(icon("Openai"));
    expect(names()).toEqual(["Extra One"]);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "setModel", provider: "custom", modelId: "x1" }]);
    fireEvent.click(icon("Custom"));
    expect(names()).toHaveLength(4);
  });

  test("a single provider needs no icons to filter by", async () => {
    render(
      <ModelPopover
        sessionState={undefined}
        store={fakeStore(MODELS) as never}
        onClose={() => {}}
      />,
    );
    await act(async () => {});

    expect(screen.queryByRole("group", { name: "Filter by provider" })).toBeNull();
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
