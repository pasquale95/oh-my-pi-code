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

  test("presets come first and arrow keys cross into the model list", async () => {
    const store = fakeStore(MODELS);
    render(
      <ModelPopover
        sessionState={presetsState(["local", "cloud"])}
        store={store as never}
        onClose={() => {}}
      />,
    );
    await screen.findByText("cloud");
    const search = screen.getByRole("combobox");
    const options = screen.getAllByRole("option");
    expect(options.slice(0, 2).map((row) => row.textContent)).toEqual(["local", "cloud"]);
    expect(search.getAttribute("aria-activedescendant")).toBe(options[0]!.id);
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(search.getAttribute("aria-activedescendant")).toBe(options[2]!.id);
    expect(options[2]?.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(search, { key: "ArrowUp" });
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
    await screen.findByText("local-1");
    const search = screen.getByRole("combobox");
    fireEvent.change(search, { target: { value: "LOCAL" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "setModelPreset", preset: "local-1" }]);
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

  test("presets arriving before the models stay visible and Enter switches them", async () => {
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
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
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

    fireEvent.click(screen.getByRole("button", { name: /p/i }));
    expect(screen.getAllByRole("option").map((row) => row.textContent)).toEqual(["local"]);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "setModelPreset", preset: "local" }]);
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
