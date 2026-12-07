// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import DOMPurify from "dompurify";
import mermaid from "mermaid";
import { createCopyButton } from "./code-block";

type DiagramTheme = "dark" | "neutral";

interface RenderedDiagram {
  // Sanitized SVG markup for the rendered diagram.
  readonly src: string;
  // Alternative text describing the diagram.
  readonly alt: string;
  // Intrinsic width of the rendered SVG, when measured.
  readonly naturalWidth?: number;
  // Intrinsic height of the rendered SVG, when measured.
  readonly naturalHeight?: number;
}

interface PendingRender {
  // Consumers still waiting on this render.
  readonly consumers: Set<symbol>;
  // The render in flight, resolving to undefined on failure.
  readonly promise: Promise<RenderedDiagram | undefined>;
}

interface RenderSubscription {
  // The finished diagram, when the render already completed.
  readonly completed?: RenderedDiagram;
  // The render this subscription shares.
  readonly promise: Promise<RenderedDiagram | undefined>;
  // Drops this subscription's claim on the shared render.
  release(): void;
}

let diagramId = 0;
let renderQueue: Promise<void> = Promise.resolve();

const completedDiagrams = new Map<string, RenderedDiagram>();
const pendingRenders = new Map<string, PendingRender>();

// ponytail: retain 16 recent diagrams; size the cache by visible diagrams if larger batches need reuse.
const MAX_CACHED_DIAGRAMS = 16;

// Diagrams render at most this tall; wider-than-tall ones scale to the
// container instead. Without a cap, mermaid's width="100%" SVG makes the
// image fill the whole sidebar and grow by its aspect ratio.
const MAX_DIAGRAM_HEIGHT = 420;

// Disable automatic document scanning; only Markdown diagram elements may render.
mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });

/** Reads and refreshes a completed diagram's position in the bounded cache.
 *
 * @param key the source and theme cache key
 * @returns the cached diagram, if present
 */
function cachedDiagram(key: string): RenderedDiagram | undefined {
  const diagram = completedDiagrams.get(key);
  if (!diagram) {
    return undefined;
  }

  // Refresh the entry so the bounded cache retains the diagrams still streaming.
  completedDiagrams.delete(key);
  completedDiagrams.set(key, diagram);

  return diagram;
}

/** Retains recently displayed diagrams without keeping the whole conversation's SVGs.
 *
 * @param key the source and theme cache key
 * @param diagram the rendered diagram to retain
 */
function cacheDiagram(key: string, diagram: RenderedDiagram): void {
  completedDiagrams.delete(key);
  completedDiagrams.set(key, diagram);
  if (completedDiagrams.size > MAX_CACHED_DIAGRAMS) {
    const oldestKey = completedDiagrams.keys().next().value;
    if (oldestKey !== undefined) {
      completedDiagrams.delete(oldestKey);
    }
  }
}

/** Serializes Mermaid's shared renderer so detached requests can be skipped before rendering.
 *
 * @param render the queued render operation
 * @returns the render operation's promise
 */
async function enqueueRender<T>(render: () => Promise<T>): Promise<T> {
  const queued = renderQueue.then(render, render);
  renderQueue = queued.then(
    () => undefined,
    () => undefined,
  );

  return queued;
}

/** Sanitizes one rendered SVG and prepares its reusable image resource and dimensions.
 *
 * @param svg the Mermaid-rendered SVG
 * @returns its sanitized image resource and dimensions
 */
function readRenderedDiagram(svg: string): RenderedDiagram {
  const safeSvg = DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["foreignObject", "a", "image", "use"],
  });
  const documentSvg = new DOMParser().parseFromString(safeSvg, "image/svg+xml");
  const viewBox = documentSvg.documentElement.getAttribute("viewBox")?.split(/\s+/).map(Number);
  const naturalWidth = viewBox?.[2];
  const naturalHeight = viewBox?.[3];
  const alt = documentSvg.querySelector("title")?.textContent || l10n.t("Mermaid diagram");
  const src = `data:image/svg+xml,${encodeURIComponent(safeSvg)}`;
  if (
    naturalWidth !== undefined &&
    naturalHeight !== undefined &&
    Number.isFinite(naturalWidth) &&
    Number.isFinite(naturalHeight) &&
    naturalWidth > 0 &&
    naturalHeight > 0
  ) {
    return { src, alt, naturalWidth, naturalHeight };
  }

  return { src, alt };
}

/** Renders one diagram in an isolated measurement stage and always removes the stage.
 *
 * @param source the Mermaid source text
 * @param theme the color theme for rendering
 * @returns the rendered diagram
 */
async function renderDiagram(source: string, theme: DiagramTheme): Promise<RenderedDiagram> {
  // Lock policy even when the diagram contains configuration directives.
  // The default `secure` key list stays in force: replacing it could
  // re-allow directives the upstream default forbids.
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    htmlLabels: false,
    theme,
    fontSize: 11.5,
  });

  // Measure in an isolated, hidden container even when the skill disclosure is closed.
  const stage = document.createElement("div");
  stage.className = "omp-mermaid-stage";
  stage.setAttribute("aria-hidden", "true");
  document.body.append(stage);
  try {
    const { svg } = await mermaid.render(`omp-mermaid-${++diagramId}`, source, stage);

    return readRenderedDiagram(svg);
  } finally {
    stage.remove();
  }
}

/** Shares queued work among connected elements showing the same source and theme.
 *
 * @param source the Mermaid source text
 * @param theme the color theme for rendering
 * @returns the subscription to the shared render
 */
function subscribeToRender(source: string, theme: DiagramTheme): RenderSubscription {
  const key = JSON.stringify([source, theme]);
  const completed = cachedDiagram(key);
  if (completed) {
    return { completed, promise: Promise.resolve(completed), release() {} };
  }

  let pending = pendingRenders.get(key);
  if (!pending) {
    const consumers = new Set<symbol>();
    let request: PendingRender;
    const promise = enqueueRender(async () => {
      const completed = cachedDiagram(key);
      if (completed) {
        return completed;
      }
      if (request.consumers.size === 0) {
        pendingRenders.delete(key);
        return undefined;
      }

      const diagram = await renderDiagram(source, theme);
      cacheDiagram(key, diagram);

      return diagram;
    });
    request = { consumers, promise };
    pendingRenders.set(key, request);
    void promise.then(
      () => {
        if (pendingRenders.get(key) === request) {
          pendingRenders.delete(key);
        }
      },
      () => {
        if (pendingRenders.get(key) === request) {
          pendingRenders.delete(key);
        }
      },
    );
    pending = request;
  }

  const consumer = Symbol();
  pending.consumers.add(consumer);
  let released = false;

  return {
    promise: pending.promise,
    release() {
      if (released) {
        return;
      }
      released = true;
      pending?.consumers.delete(consumer);
    },
  };
}

/** Renders a fenced diagram without exposing its SVG styles or links to the chat. */
class MermaidDiagram extends HTMLElement {
  #source: string | undefined;
  #generation = 0;
  #subscription: RenderSubscription | undefined;
  #themeObserver = new MutationObserver(() => this.#scheduleRender());

  /** Renders after the parser has supplied the source and follows editor theme changes. */
  connectedCallback(): void {
    // One source-copy control serves the pending source, the diagram and the fallback, so focus
    // on it survives every state change; reconnecting must not add a second.
    if (!this.querySelector(":scope > .omp-mermaid-copy")) {
      this.append(
        createCopyButton(
          l10n.t("Copy diagram source"),
          "omp-mermaid-copy",
          () => this.#source ?? "",
        ),
      );
    }
    this.#themeObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ["class", "data-vscode-theme-id"],
    });
    this.#scheduleRender();
  }

  /** Discards queued work when a streaming update replaces the diagram. */
  disconnectedCallback(): void {
    this.#generation++;
    this.#subscription?.release();
    this.#subscription = undefined;
    this.#themeObserver.disconnect();
  }

  /** Restores a finished image immediately or subscribes to the current theme's shared render. */
  #scheduleRender(): void {
    this.#subscription?.release();
    this.#subscription = undefined;
    if (!this.isConnected) {
      return;
    }
    this.#source ??= this.querySelector("code")?.textContent ?? this.textContent ?? "";
    const generation = ++this.#generation;
    const theme = document.body.matches(".vscode-dark, .vscode-high-contrast") ? "dark" : "neutral";
    const subscription = subscribeToRender(this.#source, theme);
    this.#subscription = subscription;
    if (subscription.completed) {
      this.#subscription = undefined;
      this.#showDiagram(subscription.completed);

      return;
    }
    void subscription.promise.then(
      (diagram) => {
        if (!this.#isCurrent(generation, subscription)) {
          return;
        }
        this.#subscription = undefined;
        if (diagram) {
          this.#showDiagram(diagram);
        } else {
          this.#showFallback();
        }
      },
      () => {
        if (!this.#isCurrent(generation, subscription)) {
          return;
        }
        this.#subscription = undefined;
        this.#showFallback();
      },
    );
  }

  /** Checks that an asynchronous render still belongs to this connected element.
   *
   * @param generation the render generation to check
   * @param subscription the associated render subscription
   * @returns whether the render is still current
   */
  #isCurrent(generation: number, subscription: RenderSubscription): boolean {
    return (
      this.isConnected && this.#generation === generation && this.#subscription === subscription
    );
  }

  /** Swaps the displayed content while keeping the one persistent copy button in place.
   *
   * @param content the image or source block to show
   */
  #showContent(content: Element): void {
    // Replacing only the node before the button keeps a focused button focused across every state.
    const current = this.querySelector(":scope > :not(.omp-mermaid-copy)");
    if (current) {
      current.replaceWith(content);
    } else {
      this.prepend(content);
    }
  }

  /** Fits the reusable image to this container.
   *
   * @param diagram the rendered diagram to display
   */
  #showDiagram(diagram: RenderedDiagram): void {
    const image = document.createElement("img");
    image.alt = diagram.alt;
    image.src = diagram.src;
    if (diagram.naturalWidth !== undefined && diagram.naturalHeight !== undefined) {
      const available = this.getBoundingClientRect().width;
      const scale = Math.min(
        available > 0 ? available / diagram.naturalWidth : Number.POSITIVE_INFINITY,
        MAX_DIAGRAM_HEIGHT / diagram.naturalHeight,
        1,
      );
      image.width = Math.max(1, Math.round(diagram.naturalWidth * scale));
      image.height = Math.max(1, Math.round(diagram.naturalHeight * scale));
    }

    // No painted background: the SVG blends with the theme surface behind it.
    this.#showContent(image);
  }

  /** Shows escaped source when Mermaid cannot render the diagram. */
  #showFallback(): void {
    // Incomplete streamed diagrams and invalid syntax keep their source as a plain code block.
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.className = "language-mermaid";
    code.textContent = this.#source ?? "";
    pre.append(code);
    this.#showContent(pre);
  }
}

// Custom elements work for every Markdown caller, including imperative skill output.
if (!customElements.get("omp-mermaid")) {
  customElements.define("omp-mermaid", MermaidDiagram);
}
