// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, waitFor } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { Activity } from "react";
import { TranscriptPreferencesContext } from "../helpers/transcript-preferences";
import type { OmpToolViewElement } from "../rendering/vendor/tool-views.d";
import { ToolIOCard } from "./ToolIOCard";

const CONTENT = [{ type: "text", text: "testworkspace/sample.ts" }];

function renderToolIOCard({
  name = "read",
  args = { path: "sample.ts" },
  result,
  partialResult,
  running = result === undefined,
  markdownOutput = false,
  defaultOpen = true,
}: {
  name?: string;
  args?: unknown;
  result?: unknown;
  partialResult?: unknown;
  running?: boolean;
  markdownOutput?: boolean;
  defaultOpen?: boolean;
} = {}) {
  return render(
    <ToolIOCard
      name={name}
      args={args}
      result={result}
      partialResult={partialResult}
      running={running}
      hidden={false}
      displayName={name}
      intent="Read instructions"
      defaultOpen={defaultOpen}
      markdownOutput={markdownOutput}
    />,
  );
}

describe("ToolIOCard", () => {
  test("renders streamed skill output as Markdown and replaces it with the final result", () => {
    const view = renderToolIOCard({
      args: { path: "skill://example" },
      partialResult: "# Draft\nUse **existing patterns**.",
      markdownOutput: true,
      defaultOpen: false,
    });
    const details = view.container.querySelector("details")!;
    details.open = true;
    expect(view.container.querySelector("strong")?.textContent).toBe("existing patterns");
    expect(view.container.querySelector<HTMLElement>(".omp-tool-input")?.hidden).toBe(true);
    expect(view.container.querySelector<HTMLElement>(".omp-tool-output")?.hidden).toBe(false);
    view.rerender(
      <ToolIOCard
        name="read"
        args={{ path: "skill://example" }}
        partialResult="# Stale draft"
        result={{ content: [{ type: "text", text: "# Final\n- Keep `src/` safe." }] }}
        running={false}
        hidden={false}
        displayName="read"
        intent="Read instructions"
        defaultOpen={false}
        markdownOutput
      />,
    );

    expect(view.container.querySelector(".omp-tool-markdown")?.textContent).toContain("Final");
    expect(view.container.querySelector("code")?.textContent).toBe("src/");
    expect(view.container.querySelector(".omp-tool-markdown")?.textContent).not.toContain("Draft");
    expect(view.container.querySelector(".omp-tool-markdown")?.textContent).not.toContain(
      "Stale draft",
    );
    expect(details.open).toBe(true);
  });

  test("keeps the drawn output when its tab is hidden and shown again", () => {
    // A hidden tab runs effect cleanups, and showing it runs the effects again with
    // the same payload objects the store still holds.
    const args = { path: "sample.ts" };
    const result = { content: CONTENT };
    const card = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <ToolIOCard
          name="read"
          args={args}
          result={result}
          running={false}
          hidden={false}
          displayName="read"
          intent="Read instructions"
          defaultOpen
          markdownOutput={false}
        />
      </Activity>
    );
    const view = render(card("visible"));
    const element = view.container.querySelector<OmpToolViewElement>("omp-tool-view")!;
    const data = element.data;

    // The same element with the same payload returns, so omp does not draw it again.
    view.rerender(card("hidden"));
    view.rerender(card("visible"));
    expect(view.container.querySelector("omp-tool-view")).toBe(element);
    expect(element.data).toBe(data);
  });

  test("auto-expands output only while the tool runs when the preference is on", () => {
    const card = (running: boolean, autoExpandOutput: boolean) => (
      <TranscriptPreferencesContext
        value={{
          autoExpandOutput,
          inputPreviewLines: 1,
          outputPreviewLines: 1,
          thinkingPreviewLines: 5,
        }}
      >
        <ToolIOCard
          name="bash"
          args={{ command: "make" }}
          partialResult="building"
          result={running ? undefined : { content: [{ type: "text", text: "built" }] }}
          running={running}
          hidden={false}
          displayName="bash"
          intent="Build"
          defaultOpen
        />
      </TranscriptPreferencesContext>
    );
    const size = () =>
      view.container.querySelector(".omp-tool-output-viewport")?.getAttribute("data-size");

    // Running output grows only when the reader opted in, and shrinks back when the tool ends.
    const view = render(card(true, false));
    expect(size()).toBe("preview");
    view.rerender(card(true, true));
    expect(size()).toBe("auto");
    view.rerender(card(false, true));
    expect(size()).toBe("preview");
  });

  test("highlights Bash input without interpreting command text as HTML", async () => {
    const command = 'echo "$HOME" <input.txt\n# <img src=x onerror=alert(1)>';
    const view = renderToolIOCard({ name: "bash", args: { command } });
    const element = view.container.querySelector("omp-tool-view")!;
    const body = document.createElement("div");
    body.className = "tv-body";
    const cmd = document.createElement("div");
    cmd.className = "tv-cmd";
    const text = document.createElement("span");
    text.className = "tv-cmd-text";
    text.textContent = command;
    cmd.append(text);
    body.append(cmd);
    element.append(body);

    // Highlighted tokens are colored spans whose text stays literal.
    const input = view.container.querySelector(".omp-tool-summary")!;
    const tokens = () =>
      Array.from(input.querySelectorAll("span[class^='omp-tk-']"), (node) => node.textContent);
    await waitFor(() => {
      expect(tokens()).toContain("$HOME");
    });
    expect(input.querySelector(".omp-tool-summary-main")?.textContent).toBe(command);
    expect(input.querySelector("img")).toBeNull();
    expect(tokens().some((token) => token?.includes("<img src=x onerror=alert(1)>"))).toBe(true);

    text.textContent = 'printf "%s" "$USER"';
    await waitFor(() => {
      expect(input.querySelector(".omp-tool-summary-main")?.textContent).toBe(
        'printf "%s" "$USER"',
      );
      expect(tokens()).toContain("$USER");
    });
  });

  test("a card the browser skips catches up once its turn is near the screen", async () => {
    // The turn is off screen while omp draws the command.
    const view = render(
      <div className="omp-turn">
        <ToolIOCard
          name="bash"
          args={{ command: "make" }}
          running
          hidden={false}
          displayName="bash"
          intent="Build"
          defaultOpen
        />
      </div>,
    );
    let isSkipped = true;
    view.container.querySelector("details")!.checkVisibility = () => !isSkipped;
    view.container.querySelector("omp-tool-view")!.innerHTML =
      '<div class="tv-body"><div class="tv-cmd"><span class="tv-cmd-text">make</span></div></div>';
    await new Promise((resolve) => setTimeout(resolve, 50));
    const input = view.container.querySelector(".omp-tool-summary-main")!;
    expect(input.textContent).toBe("");

    // Scrolling to it shows the command, although nothing about the card changed since.
    isSkipped = false;
    view.container
      .querySelector(".omp-turn")!
      .dispatchEvent(new Event("contentvisibilityautostatechange"));
    await waitFor(() => expect(input.textContent).toBe("make"));
  });

  test("keeps input expansion independent across native updates", async () => {
    const command = "1\n2\n3\n4\n5\n6";
    const view = renderToolIOCard({ name: "bash", args: { command } });
    const native = view.container.querySelector("omp-tool-view")!;
    native.innerHTML = `<div class="tv-body"><div class="tv-cmd"><span class="tv-cmd-text">${command}</span></div></div>`;
    const button = await view.findByRole("button", { name: "Expand input" });
    // Only a preview that hides text is a keyboard stop.
    expect(view.getByRole("group", { name: "IN" }).tabIndex).toBe(0);
    fireEvent.click(button);
    expect(view.queryByRole("group", { name: "IN" })).toBeNull();
    expect(view.container.querySelector(".omp-tool-summary")?.getAttribute("data-expanded")).toBe(
      "true",
    );
    expect(
      view.container.querySelector(".omp-tool-output-viewport")?.getAttribute("data-size"),
    ).toBe("preview");
    native.querySelector(".tv-cmd-text")!.textContent = `${command}\nlast`;
    await waitFor(() =>
      expect(view.container.querySelector(".omp-tool-summary-main")?.textContent).toContain("last"),
    );
    expect(view.getByRole("button", { name: "Collapse input" })).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Collapse input" }));
    expect(view.container.querySelector(".omp-tool-summary")?.getAttribute("data-expanded")).toBe(
      "false",
    );
  });

  test("opens tool images in the chat instead of invoking the native popup", async () => {
    const view = renderToolIOCard({ result: { content: CONTENT }, running: false });
    const native = view.container.querySelector("omp-tool-view")!;
    native.innerHTML =
      '<div class="tv-body"><div class="tv-imgs"><button type="button"><img class="tv-img" src="data:image/png;base64,aGVsbG8=" alt="tool result 1"></button></div></div>';
    const image = native.querySelector("img")!;
    Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 10 } });
    const trigger = native.querySelector("button")!;
    let popupOpened = false;
    trigger.addEventListener("click", () => {
      popupOpened = true;
    });

    trigger.focus();
    fireEvent.click(image);
    expect(await view.findByRole("dialog")).toBeTruthy();
    expect(popupOpened).toBe(false);
  });

  test("replaces a failed tool image with an unavailable placeholder", async () => {
    const view = renderToolIOCard({
      args: { path: "missing.png" },
      result: { content: CONTENT },
      running: false,
    });
    const native = view.container.querySelector("omp-tool-view")!;
    native.innerHTML =
      '<div class="tv-body"><div class="tv-imgs"><button type="button" aria-label="Open tool result image 1"><img class="tv-img" src="data:image/png;base64,invalid" alt="tool result 1"></button></div></div>';

    fireEvent.error(native.querySelector("img")!);
    expect(await view.findByRole("button", { name: "Image unavailable" })).toBeDisabled();
    expect(view.queryByRole("dialog")).toBeNull();
  });

  test("rewrites a remote image in rendered tool markdown into a link", async () => {
    // omp's tool-card markdown is built outside the transcript renderer, so the
    // shared rewrite must run on the rendered element, not on its source text.
    const view = renderToolIOCard({ result: { content: CONTENT }, running: false });
    const native = view.container.querySelector("omp-tool-view")!;
    native.innerHTML =
      '<div class="tv-body"><div class="tr-md"><p><img src="https://example.com/chart.png" alt="chart"></p></div>' +
      '<div class="tv-imgs"><button type="button"><img class="tv-img" src="data:image/png;base64,aGVsbG8=" alt="tool result 1"></button></div></div>';

    await waitFor(() => {
      const rendered = native.querySelector(".tr-md")!;
      expect(rendered.querySelector("img")).toBeNull();
      expect(rendered.querySelector("a")?.getAttribute("href")).toBe(
        "https://example.com/chart.png",
      );
    });

    // Embedded result thumbnails remain images.
    expect(native.querySelector(".tv-img")).not.toBeNull();
  });

  test("preserves a collapsed disclosure and mounted native element across result updates", () => {
    const args = { i: "Find matches", pattern: "hello", path: "src" };
    const view = renderToolIOCard({
      name: "grep",
      args,
      result: { content: CONTENT },
      running: false,
    });
    const details = view.container.querySelector("details")!;
    const element = view.container.querySelector("omp-tool-view");
    details.open = false;
    view.rerender(
      <ToolIOCard
        name="grep"
        args={args}
        result={{ content: [{ type: "text", text: "updated" }] }}
        running={false}
        hidden={false}
        displayName="grep"
        intent="Find matches"
        defaultOpen
      />,
    );

    expect(details.open).toBe(false);
    expect(view.container.querySelector("omp-tool-view")).toBe(element);
  });
});
