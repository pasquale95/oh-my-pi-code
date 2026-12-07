// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { waitFor } from "@testing-library/dom";
import type { Mock } from "bun:test";
import { afterAll, afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import type { RenderResult } from "mermaid";
import mermaid from "mermaid";
import "./mermaid";

const LIGHT_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect width="100" height="50" fill="white" /></svg>';
const DARK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect width="100" height="50" fill="black" /></svg>';
let render: Mock<typeof mermaid.render>;
let host: HTMLDivElement | undefined;

/** Connects a parsed fragment because happy-dom upgrades elements before their children are parsed. */
function replaceMarkdown(html: string): void {
  const fragment = document.createElement("template");
  fragment.innerHTML = html;
  host!.replaceChildren(fragment.content);
}

beforeAll(() => {
  // The component preload supplies the DOM; restore the expensive renderer after this file.
  render = spyOn(mermaid, "render");
});

afterEach(() => {
  host?.remove();
  host = undefined;
  document.body.className = "";
  render.mockReset();
});

afterAll(() => {
  render.mockRestore();
});

test("a completed diagram survives streamed HTML replacements and changes with the theme", async () => {
  // Render a diagram through the actual custom-element lifecycle.
  render.mockResolvedValue({ svg: LIGHT_SVG, diagramType: "flowchart" });
  const html =
    "<omp-mermaid><pre><code>flowchart LR\nStreaming --> Replacement</code></pre></omp-mermaid>";
  host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  await waitFor(() => expect(host!.querySelector("img")).not.toBeNull());
  const originalImage = host.querySelector("img")!.src;

  // Replacing a Markdown fragment must restore the finished image synchronously without rerendering.
  for (let update = 0; update < 40; update++) {
    replaceMarkdown(`${html}<p>Streaming update ${update}</p>`);
    expect(host.querySelector("img")?.src).toBe(originalImage);
    expect(host.querySelector("pre")).toBeNull();
  }
  expect(render).toHaveBeenCalledTimes(1);

  // A different editor theme must replace the cached image with a new render.
  render.mockResolvedValue({ svg: DARK_SVG, diagramType: "flowchart" });
  document.body.classList.add("vscode-dark");
  await waitFor(() => expect(host!.querySelector("img")?.src).not.toBe(originalImage));
  expect(render).toHaveBeenCalledTimes(2);
});

test("streamed replacements share unfinished work and skip detached diagram sources", async () => {
  // Hold the renderer while Markdown replaces the same source and then several obsolete sources.
  const pending = Promise.withResolvers<RenderResult>();
  render.mockReturnValueOnce(pending.promise);
  render.mockResolvedValue({ svg: LIGHT_SVG, diagramType: "flowchart" });
  host = document.createElement("div");
  host.innerHTML = "<omp-mermaid><code>flowchart LR\nInitial --> Pending</code></omp-mermaid>";
  document.body.append(host);
  await waitFor(() => expect(render).toHaveBeenCalledTimes(1));
  replaceMarkdown("<omp-mermaid><code>flowchart LR\nInitial --> Pending</code></omp-mermaid>");
  await Promise.resolve();
  for (let update = 0; update < 20; update++) {
    replaceMarkdown(
      `<omp-mermaid><code>flowchart LR\nObsolete${update} --> Pending</code></omp-mermaid>`,
    );
    await Promise.resolve();
  }
  replaceMarkdown("<omp-mermaid><code>flowchart LR\nFinal --> Visible</code></omp-mermaid>");
  expect(document.querySelectorAll(".omp-mermaid-stage")).toHaveLength(1);

  // Only the running source and the final connected source need expensive renders.
  pending.resolve({ svg: LIGHT_SVG, diagramType: "flowchart" });
  await waitFor(() => expect(host!.querySelector("img")).not.toBeNull());
  expect(render).toHaveBeenCalledTimes(2);
  expect(document.querySelector(".omp-mermaid-stage")).toBeNull();
});

test("a diagram that fails to render falls back to plain source that copies its exact text", async () => {
  // A source ending in a blank line must be copied unchanged.
  render.mockRejectedValue(new Error("parse error"));
  host = document.createElement("div");
  document.body.append(host);
  replaceMarkdown(
    "<omp-mermaid><pre><code>flowchart LR\nBroken --&gt;\n</code></pre></omp-mermaid>",
  );
  await waitFor(() =>
    expect(host!.querySelector("omp-mermaid > pre > code.language-mermaid")).not.toBeNull(),
  );
  expect(host.querySelector("omp-code")).toBeNull();

  // The persistent diagram control stays the only button, and it writes the source unchanged.
  const buttons = host.querySelectorAll<HTMLButtonElement>("button");
  expect(buttons).toHaveLength(1);
  const button = host.querySelector<HTMLButtonElement>(
    'omp-mermaid > button[aria-label="Copy diagram source"]',
  );
  expect(button).not.toBeNull();
  const previous = await navigator.clipboard.readText();
  try {
    button!.click();
    await waitFor(async () =>
      expect(await navigator.clipboard.readText()).toBe("flowchart LR\nBroken -->\n"),
    );
  } finally {
    await navigator.clipboard.writeText(previous);
  }
});
