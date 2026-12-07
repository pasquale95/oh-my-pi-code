// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { Mock } from "bun:test";
import { afterAll, afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import type mermaidType from "mermaid";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { installJsdom, removeJsdom } from "../../../../test/jsdom";
import type { MarkdownBlock as MarkdownBlockType } from "./MarkdownBlock";

// The sanitizer must keep <omp-mermaid>, which happy-dom strips, so this file registers jsdom
// globals for its own lifetime only. React, the renderer and Mermaid bind to the active window
// when they load, so they are imported after registration. The file is .ts (no happy-dom
// preload) and mounts with createRoot because React Testing Library conflicts with that tier.

const SOURCE = "flowchart LR\nBroken -->";
const MARKDOWN = `\`\`\`mermaid\n${SOURCE}\n\`\`\`\n\n\`\`\`bash\necho one\n\`\`\`\n\n\`\`\`bash\necho two\n\`\`\``;

let render: Mock<typeof mermaidType.render>;
let root: Root | undefined;
let host: HTMLDivElement | undefined;
let MarkdownBlock: typeof MarkdownBlockType;
let rejectRender: (() => void) | undefined;

beforeAll(async () => {
  installJsdom();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  // Dynamic imports: these modules bind to the DOM that exists when they load.
  const mermaid = (await import("mermaid")).default;
  ({ MarkdownBlock } = await import("./MarkdownBlock"));
  render = spyOn(mermaid, "render");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

afterAll(() => {
  render.mockRestore();

  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  removeJsdom();
});

/** Holds every diagram render pending until rejectRender fails them all. */
function holdRenders(): void {
  const { promise, reject } = Promise.withResolvers<never>();
  promise.catch(() => undefined);
  rejectRender = () => reject(new Error("parse error"));
  render.mockReturnValue(promise);
}

/**
 * Mounts or updates the block under test.
 *
 * @param text the markdown to render
 */
async function show(text: string): Promise<void> {
  if (!root) {
    host = document.createElement("div");
    document.body.append(host);
    const { createRoot } = await import("react-dom/client");
    root = createRoot(host);
  }
  await act(async () => root!.render(createElement(MarkdownBlock, { text })));
}

/**
 * Polls until a condition holds.
 *
 * @param condition the check to repeat
 */
async function until(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (condition()) {
      return;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("condition never held");
}

test("focus on a code block's copy button stays on that block when a diagram's button appears", async () => {
  // Wait for the failed diagram to swap its raw source for the fallback.
  holdRenders();
  await show(MARKDOWN);
  const raw = host!.querySelector("omp-mermaid > pre");
  rejectRender!();
  await until(() => host!.querySelector("omp-mermaid > pre") !== raw);

  // Focus the first fence's button, then append prose the way a stream does.
  const blockOf = (text: string): Element | undefined =>
    Array.from(host!.querySelectorAll("omp-code")).find((block) =>
      block.textContent?.includes(text),
    );
  blockOf("echo one")!.querySelector("button")!.focus();
  await show(`${MARKDOWN}\n\nDone.`);

  // Focus stays on fence one, not on fence two.
  expect(document.activeElement).toBe(blockOf("echo one")!.querySelector("button"));
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Copy code");
});

test("focus on a diagram's copy button survives the swap and the render settling", async () => {
  // Wait for the fallback, then focus the diagram's own button.
  holdRenders();
  await show(MARKDOWN);
  const raw = host!.querySelector("omp-mermaid > pre");
  rejectRender!();
  await until(() => host!.querySelector("omp-mermaid > pre") !== raw);
  host!.querySelector<HTMLButtonElement>("omp-mermaid > button")!.focus();
  holdRenders();
  await show(`${MARKDOWN}\n\nDone.`);

  // The new diagram already has its button, so focus moves to it immediately.
  const button = host!.querySelector("omp-mermaid > button");
  expect(button?.getAttribute("aria-label")).toBe("Copy diagram source");
  expect(document.activeElement).toBe(button);

  // The rejected render replaces only the content, so the button keeps focus.
  const pending = host!.querySelector("omp-mermaid > pre");
  rejectRender!();
  await until(() => host!.querySelector("omp-mermaid > pre") !== pending);
  expect(host!.querySelector("omp-mermaid > button")).toBe(button);
  expect(document.activeElement).toBe(button);
});

test("focus returns to a raw code block's own copy button, not a button inside its code", async () => {
  // A raw pre carrying its own button, focused on the copy control the wrapper adds.
  const markdown = "<pre><button>inner</button>echo raw</pre>";
  await show(markdown);
  host!.querySelector<HTMLButtonElement>("omp-code > .omp-code-copy")!.focus();

  // Append prose the way a stream does.
  await show(`${markdown}\n\nDone.`);

  // Focus lands on the new block's copy control.
  expect(document.activeElement).toBe(host!.querySelector("omp-code > .omp-code-copy"));
});
