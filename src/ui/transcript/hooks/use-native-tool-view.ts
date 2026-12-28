// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import DOMPurify from "dompurify";
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { isRecord } from "../../../protocol/json";
import {
  clickedImage,
  inputOverflows,
  markChipOverflow,
  markImageState,
  outputPreviewHeight,
  type ImagePreview,
} from "../helpers/tool-layout";
import { hideToolInputs, relocateToolSummary, toolInputPreview } from "../helpers/tool-output";
import { toText } from "../helpers/tool-text";
import { highlightCode, isHighlightable, useSyntaxThemeRevision } from "../rendering/highlight";
import { linkExternalImages, renderMarkdown } from "../rendering/markdown";
import type { OmpToolViewElement } from "../rendering/vendor/tool-views.d";

interface NativeToolViewOptions {
  // The invoked tool name, used by omp's renderer.
  readonly name: string;
  // The original tool arguments.
  readonly args: unknown;
  // The final tool result, or undefined before completion.
  readonly result: unknown;
  // Output streamed before completion.
  readonly partialResult: unknown;
  // Whether the tool is actively executing.
  readonly running: boolean;
  // Whether output renders as Markdown without an input section.
  readonly markdownOutput: boolean;
  // Lines the collapsed input preview shows.
  readonly inputPreviewLines: number;
  // Lines the collapsed output preview shows.
  readonly outputPreviewLines: number;
}

/**
 * Highlights the code of a copied native input preview in place.
 *
 * @param preview the copied input preview
 * @param name the invoked tool name
 * @param args the original invocation arguments
 */
function highlightToolInput(preview: HTMLElement, name: string, args: unknown): void {
  // A bash command is highlighted as a whole.
  if (name === "bash") {
    preview.innerHTML = DOMPurify.sanitize(highlightCode(preview.textContent ?? "", "bash"));
    return;
  }

  // Other tools highlight each code cell in the language they were given.
  const language = isRecord(args) ? args.language : undefined;
  if (typeof language === "string" && isHighlightable(language)) {
    preview.querySelectorAll<HTMLElement>(".omp-tool-eval-code").forEach((code) => {
      code.innerHTML = DOMPurify.sanitize(highlightCode(code.textContent ?? "", language));
    });
  }
}

/**
 * Remembers the inputs an effect last applied and reports whether they differ now.
 * A hidden tab runs its effects again when shown, with inputs that did not change.
 *
 * @param applied the inputs the effect applied last
 * @param inputs the inputs of this run
 * @returns true when the effect must apply the inputs again
 */
function inputsChanged(
  applied: { current: readonly unknown[] },
  inputs: readonly unknown[],
): boolean {
  // Compare each input by identity, like React's own dependency check.
  if (
    applied.current.length === inputs.length &&
    inputs.every((input, index) => Object.is(input, applied.current[index]))
  ) {
    return false;
  }
  applied.current = inputs;
  return true;
}

/** State and DOM anchors for ToolIOCard's native tool output. */
export interface NativeToolViewState {
  // Anchor that keeps omp's tool view mounted across React updates.
  readonly hostRef: RefObject<HTMLDivElement | null>;
  // Anchor the highlighted input preview renders into.
  readonly inputMainRef: RefObject<HTMLDivElement | null>;
  // Anchor the heading's chip row renders into.
  readonly metadataRef: RefObject<HTMLSpanElement | null>;
  // Whether the input section is expanded past its preview.
  readonly inputExpanded: boolean;
  // Expands or collapses the input section.
  readonly setInputExpanded: Dispatch<SetStateAction<boolean>>;
  // Whether the input preview hides more lines than it shows.
  readonly inputHasMore: boolean;
  // The reader's output expansion choice, or undefined while the reader has not chosen.
  readonly outputExpanded: boolean | undefined;
  // Expands or collapses the output section.
  readonly setOutputExpanded: Dispatch<SetStateAction<boolean | undefined>>;
  // Lines the collapsed output preview hides.
  readonly hiddenLines: number;
  // The image opened in the shared viewer, when any.
  readonly imagePreview: ImagePreview | undefined;
  // Opens or closes the shared image viewer.
  readonly setImagePreview: Dispatch<SetStateAction<ImagePreview | undefined>>;
}

/**
 * Owns omp's imperative tool view while exposing only the card's React-facing state.
 *
 * The custom element resets its inner expansion on data assignment and unmounts
 * asynchronously on disconnect, so the host remains mounted and payloads are
 * assigned only when their inputs change.
 *
 * @param options current tool payload and output rendering mode
 * @returns DOM anchors and preview state for the shared IO card
 */
export function useNativeToolView({
  name,
  args,
  result,
  partialResult,
  running,
  markdownOutput,
  inputPreviewLines,
  outputPreviewLines,
}: NativeToolViewOptions): NativeToolViewState {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const inputMainRef = useRef<HTMLDivElement | null>(null);
  const metadataRef = useRef<HTMLSpanElement | null>(null);
  const elementRef = useRef<HTMLElement | null>(null);
  const dataRef = useRef({ args, result });
  // Inputs last given to the element, so a tab shown again does not redraw it.
  const assignedRef = useRef<readonly unknown[]>([]);
  const renderedMarkdownRef = useRef<readonly unknown[]>([]);
  // Lets a theme change re-highlight the input without rebuilding the native view.
  const refreshOutputRef = useRef<() => void>(undefined);
  // Read by the measuring callback, which outlives a render.
  const previewLinesRef = useRef({ input: inputPreviewLines, output: outputPreviewLines });
  const syntaxThemeRevision = useSyntaxThemeRevision();
  const [inputExpanded, setInputExpanded] = useState(false);
  const [inputHasMore, setInputHasMore] = useState(false);
  const [outputExpanded, setOutputExpanded] = useState<boolean>();
  const [hiddenLines, setHiddenLines] = useState(0);
  const [imagePreview, setImagePreview] = useState<ImagePreview>();

  // React owns only the host div so updates preserve the output's mounted DOM.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }

    // Reuse the output omp already drew when a hidden tab is shown again; a new
    // element would start empty and grow, moving the transcript.
    let element = elementRef.current;
    if (element?.localName !== (markdownOutput ? "div" : "omp-tool-view")) {
      element?.remove();
      element = document.createElement(markdownOutput ? "div" : "omp-tool-view");
      if (markdownOutput) {
        element.className = "omp-message-body omp-tool-markdown";
      }
      host.appendChild(element);
      elementRef.current = element;
      assignedRef.current = [];
      renderedMarkdownRef.current = [];
    }

    // Let omp render complete rich output; one outer preview owns its height and disclosure.
    let frame = 0;
    let isOutdated = false;
    const card = host.closest("details") ?? host;
    const updateOutput = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // A card in a turn the browser skips waits until it is near the screen: reading its layout
        // would draw that whole turn. A folded card is not skipped, because its heading shows.
        isOutdated = !card.checkVisibility({ contentVisibilityAuto: true });
        if (isOutdated) {
          return;
        }

        // omp's renderer builds its own markdown, so its images need the same
        // rewrite the transcript applies; thumbnails are embedded and unaffected.
        linkExternalImages(element);
        if (!markdownOutput) {
          hideToolInputs(element, name, dataRef.current.args, dataRef.current.result);

          // Show the compact highlighted input in IN, replacing it only when it changed.
          const input = inputMainRef.current;
          if (input) {
            const preview = toolInputPreview(element, name);
            highlightToolInput(preview, name, dataRef.current.args);
            if (!input.firstChild?.isEqualNode(preview)) {
              input.replaceChildren(preview);
            }
            setInputHasMore(inputOverflows(input, previewLinesRef.current.input));
          }

          // Move the summary chips into the heading and hide those that do not fit.
          const metadata = metadataRef.current;
          if (metadata) {
            relocateToolSummary(element, metadata);
            markChipOverflow(metadata);
          }
          element.querySelectorAll<HTMLButtonElement>(".tv-expand").forEach((button) => {
            if (button.textContent !== "collapse") {
              button.click();
            }
          });
        }

        // Measure the collapsed output preview and how many lines it hides.
        const lineHeight = Number.parseFloat(getComputedStyle(host).lineHeight);
        if (!markdownOutput && host.clientWidth > 0 && lineHeight > 0) {
          const previewHeight = outputPreviewHeight(
            element,
            lineHeight,
            previewLinesRef.current.output,
          );
          host.style.setProperty("--omp-tool-output-preview-height", `${previewHeight}px`);
          const height = element.getBoundingClientRect().height;
          setHiddenLines(Math.max(0, Math.ceil((height - previewHeight) / lineHeight)));
        }
      });
    };
    refreshOutputRef.current = updateOutput;

    // Capture native image failures before the browser leaves an unusable broken-image button.
    const imageStateChanged = (event: Event) => {
      if (markImageState(event)) {
        updateOutput();
      }
    };

    // Route native image buttons into the shared viewer instead of opening a blocked popup.
    const openImage = (event: MouseEvent) => {
      const preview = clickedImage(event);
      if (preview) {
        setImagePreview(preview);
      }
    };
    host.addEventListener("load", imageStateChanged, true);
    host.addEventListener("error", imageStateChanged, true);
    host.addEventListener("click", openImage, true);
    const outputObserver = new ResizeObserver(updateOutput);
    outputObserver.observe(element);
    // The heading's chip row also narrows while the card is closed and its output is not drawn.
    // The heading itself tells when a hidden card shows again, as its chip row may still be empty.
    if (metadataRef.current) {
      outputObserver.observe(metadataRef.current);
      outputObserver.observe(metadataRef.current.parentElement!);
    }

    // Catch up on what changed while the browser skipped the card's turn.
    const turn = host.closest(".omp-turn");
    const catchUp = () => {
      if (isOutdated) {
        updateOutput();
      }
    };
    turn?.addEventListener("contentvisibilityautostatechange", catchUp);

    // Native output rerenders asynchronously; classify its invocation decorations before measuring it.
    const contentObserver = new MutationObserver(updateOutput);
    contentObserver.observe(element, { childList: true, subtree: true, characterData: true });

    // Stop watching the output but keep it: hiding a tab runs this cleanup too, and
    // a real unmount removes the element together with its host.
    return () => {
      host.removeEventListener("load", imageStateChanged, true);
      host.removeEventListener("error", imageStateChanged, true);
      host.removeEventListener("click", openImage, true);
      turn?.removeEventListener("contentvisibilityautostatechange", catchUp);
      contentObserver.disconnect();
      outputObserver.disconnect();
      cancelAnimationFrame(frame);
      refreshOutputRef.current = undefined;
    };
  }, [name, markdownOutput]);

  // Highlighted input carries the old theme's colors until it is rebuilt.
  useEffect(() => {
    refreshOutputRef.current?.();
  }, [syntaxThemeRevision]);

  // A changed preview size is measured again without rebuilding the native view.
  useEffect(() => {
    previewLinesRef.current = { input: inputPreviewLines, output: outputPreviewLines };
    refreshOutputRef.current?.();
  }, [inputPreviewLines, outputPreviewLines]);

  // Assign only changed payloads; omp resets its internal expansion on each assignment.
  useEffect(() => {
    const element = elementRef.current;
    if (
      !element ||
      !inputsChanged(assignedRef, [name, args, partialResult, result, running, markdownOutput])
    ) {
      return;
    }
    dataRef.current = { args, result };
    if (!markdownOutput) {
      (element as OmpToolViewElement).data = {
        name,
        args: args ?? {},
        result,
        partial: running ? toText(partialResult) : undefined,
        running,
        // Open native output fully; the outer disclosure and preview control visibility.
        defaultOpen: true,
      };
    }
  }, [name, args, partialResult, result, running, markdownOutput]);

  // Markdown output follows the result and highlights its code again on theme changes.
  useEffect(() => {
    const element = elementRef.current;
    if (
      !element ||
      !markdownOutput ||
      !inputsChanged(renderedMarkdownRef, [partialResult, result, syntaxThemeRevision])
    ) {
      return;
    }

    // Format only the view; the editor continues to receive the original host output.
    const output =
      result === undefined ? partialResult : isRecord(result) ? result.content : result;
    element.innerHTML = renderMarkdown(toText(output) ?? "");
  }, [partialResult, result, markdownOutput, syntaxThemeRevision]);

  return {
    hostRef,
    inputMainRef,
    metadataRef,
    inputExpanded,
    setInputExpanded,
    inputHasMore,
    outputExpanded,
    setOutputExpanded,
    hiddenLines,
    imagePreview,
    setImagePreview,
  };
}
