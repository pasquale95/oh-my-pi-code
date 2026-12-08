// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  Marked,
  type MarkedExtension,
  type MarkedOptions,
  type RendererObject,
} from "@oh-my-pi/pi-utils/marked";
import DOMPurify from "dompurify";
import "./code-block";
import { highlightCode, isHighlightable } from "./highlight";
import { mathExtension, typesetMath } from "./math";
import "./mermaid";

/**
 * Escapes a value for safe inclusion in a quoted HTML attribute.
 *
 * @param value the attribute value to escape
 * @returns the escaped attribute value
 */
function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Escapes raw HTML so it shows as typed. The class keeps its line breaks and indentation.
 *
 * @param html the raw HTML source text
 * @returns an inline element holding the escaped text
 */
export function rawHtmlText(html: string): string {
  return `<span class="omp-raw-html">${escapeAttribute(html)}</span>`;
}

// Tag names are probed here, where no custom element is registered, so no constructor runs.
let inertDocument: Document | undefined;
// One comment, or one tag with its quoted attribute values, so `<` inside either is never read as a tag.
const HTML_TAG_RE = /<!--[\s\S]*?(?:-->|$)|<\/?([A-Za-z][\w-]*)(?:"[^"]*"|'[^']*'|[^"'>])*/g;

/**
 * Tells whether every tag in a raw HTML token is an element HTML knows. Hyphenated custom
 * names count as unknown and are rejected before any element is created. Comments and
 * attribute values are skipped, since a `<T>` there is text, not a tag.
 *
 * @param html the raw HTML source text
 * @returns true when the token may render as HTML
 */
function isKnownHtml(html: string): boolean {
  inertDocument ??= document.implementation.createHTMLDocument("");
  for (const [, name] of html.matchAll(HTML_TAG_RE)) {
    // A comment has no name and never renders, so it needs no check.
    if (name === undefined) {
      continue;
    }
    const element = name.includes("-") ? undefined : inertDocument.createElement(name);
    if (!element || Object.prototype.toString.call(element) === "[object HTMLUnknownElement]") {
      return false;
    }
  }

  return true;
}

/**
 * Turns every non-embedded image under `root` into a link. A reply renders
 * through this module, but `omp`'s own tool-card renderer builds its markup
 * from a separate markdown pass, so the rewrite must also apply to rendered
 * DOM the page did not produce through `renderMarkdown`.
 *
 * @param root the parsed or live DOM to rewrite in place
 */
export function linkExternalImages(root: ParentNode): void {
  for (const image of Array.from(root.querySelectorAll("img"))) {
    // Embedded images cannot reach the network, so they stay images.
    const src = image.getAttribute("src") ?? "";
    if (/^data:image\//i.test(src)) {
      continue;
    }

    // Nesting an anchor inside a linked image is invalid and repoints the
    // visible label, so a badge keeps its text and the outer link its target.
    const label = image.getAttribute("alt") || src;
    if (image.closest("a")) {
      image.replaceWith(label);
      continue;
    }

    // A source-less image has no destination to offer, so drop it entirely.
    if (!src) {
      image.remove();
      continue;
    }

    // Keep the description clickable and let the link rules vet the URL.
    const anchor = document.createElement("a");
    anchor.setAttribute("href", src);
    anchor.textContent = label;
    image.replaceWith(anchor);
  }
}

/**
 * Wraps every `pre` the renderer did not produce, such as raw HTML in the source, in an
 * `omp-code` element so it gets the same copy button. One newline is appended to its text
 * to match the renderer's output, which the button strips again.
 *
 * @param root the parsed DOM to rewrite in place
 */
function wrapRawCodeBlocks(root: ParentNode): void {
  for (const pre of Array.from(root.querySelectorAll("pre"))) {
    // Fences and diagrams are already wrapped by their renderers.
    if (pre.closest("omp-code, omp-mermaid")) {
      continue;
    }

    // Created through the template's own document so nothing upgrades before insertion.
    const wrapper = pre.ownerDocument.createElement("omp-code");
    pre.replaceWith(wrapper);
    // The page parses this HTML once more and drops a leading newline directly inside `pre`.
    // nodeType 3 is a text node; the `Node` global is not available to every caller.
    if (pre.firstChild?.nodeType === 3 && pre.firstChild.textContent?.startsWith("\n")) {
      pre.prepend("\n");
    }
    pre.append("\n");
    wrapper.append(pre);
  }
}

// Typed as RendererObject so each method's `this` is the Renderer (not the option's union).
const renderer: RendererObject = {
  link(token) {
    // The pinned renderer uses encodeURI directly, double-encoding existing escapes.
    const href = encodeURI(token.href).replace(/%25([0-9a-f]{2})/gi, "%$1");
    const title = token.title ? ` title="${escapeAttribute(token.title)}"` : "";

    return `<a href="${escapeAttribute(href)}"${title}>${this.parser.parseInline(token.tokens)}</a>`;
  },
  code(token) {
    const language = (token.lang ?? "").match(/^[\w-]+/)?.[0].toLowerCase() ?? "";
    if (language === "mermaid") {
      return `<omp-mermaid><pre><code class="language-mermaid">${escapeAttribute(token.text)}</code></pre></omp-mermaid>\n`;
    }
    // Indented blocks keep their line terminator in `text`; a fence's final newline is source.
    const source =
      token.codeBlockStyle === "indented" ? token.text.replace(/\n+$/, "") : token.text;

    // Unknown and plain languages carry escaped text; highlightable ones carry token spans.
    const body =
      language && isHighlightable(language)
        ? highlightCode(source, language)
        : escapeAttribute(source);
    const className = language ? ` class="language-${language}"` : "";

    // One appended newline keeps the last line's height; the copy control strips exactly it.
    return `<omp-code><pre><code${className}>${body}\n</code></pre></omp-code>\n`;
  },
  html(token) {
    // Placeholders such as `<path>` or `<T>` show as text; the sanitizer would drop them and the text after them.
    return isKnownHtml(token.text) ? token.text : rawHtmlText(token.text);
  },
};

// Replies render on every streaming frame, so they share one parser instead of building one per render.
const replyParser = new Marked({ renderer }, mathExtension);

/**
 * Renders markdown to sanitized HTML. `marked` here is oh-my-pi's own
 * behavior-compatible reimplementation — it does not sanitize on its own, so every result is still run
 * through DOMPurify before it is ever assigned as innerHTML. Transcript
 * content ultimately originates from an LLM response, which is untrusted
 * from a security standpoint even though it's "our own" agent.
 *
 * Fenced code is highlighted with VS Code's grammars for the bundled
 * languages. The colored token spans still pass through DOMPurify with the
 * rest of the Markdown output; unknown languages emit escaped source. Every
 * non-mermaid fence is wrapped in a copy-button element. Mermaid fences
 * retain escaped source until their shared diagram element renders.
 *
 * @param source the markdown text to render
 * @param options rendering options
 * @param options.breaks whether a single newline renders as a line break, as typed prose expects
 * @param options.extension Markdown tokenizer and renderer additions for this render only
 * @returns sanitized HTML ready to assign as innerHTML
 */
export function renderMarkdown(
  source: string,
  options: { breaks?: boolean; extension?: MarkedExtension } = {},
): string {
  const parseOptions: MarkedOptions & { async: false } = {
    async: false,
    gfm: true,
    breaks: options.breaks ?? false,
  };
  // Extensions belong to one Marked instance, so a caller's extension gets its own parser.
  // It comes last so its renderer methods, such as a user message's `html`, win.
  const parser = options.extension
    ? new Marked({ renderer }, mathExtension, options.extension)
    : replyParser;
  const html = parser.parse(source, parseOptions);

  const sanitized = DOMPurify.sanitize(html, {
    ADD_TAGS: ["omp-mermaid", "omp-code", "omp-math"],
    // Custom elements are hyphenated, so DOMPurify gates them behind an explicit
    // name check. Matching only the renderer's own elements keeps agent-authored
    // markup from minting other omp-* elements the page's scripts upgrade or typeset.
    CUSTOM_ELEMENT_HANDLING: {
      tagNameCheck: (tagName) =>
        tagName === "omp-mermaid" || tagName === "omp-code" || tagName === "omp-math",
    },
    // Right after stripping `style`, forbid every element that turns a
    // reply into a network request on its own: a `<picture>` source or a
    // `poster` would fetch a URL even when the image itself is embedded.
    // Mermaid SVGs reach the page as embedded images, never as markup.
    FORBID_TAGS: ["style", "picture", "source", "video", "audio", "track", "svg", "math"],
    FORBID_ATTR: ["style", "srcset", "poster", "background"],
  });

  // Most replies carry no image, no math and only renderer-wrapped code; skip the DOM round trip for them.
  if (
    !sanitized.includes("<img") &&
    !sanitized.includes("<omp-math") &&
    !/(?<!<omp-(?:code|mermaid)>)<pre/.test(sanitized)
  ) {
    return sanitized;
  }

  // Parse detached so nothing in the draft can load while it is inspected.
  const template = document.createElement("template");
  template.innerHTML = sanitized;
  linkExternalImages(template.content);
  wrapRawCodeBlocks(template.content);
  // Math is typeset last, and each result is sanitized on its own, so the page sanitizer never admits MathML.
  typesetMath(template.content);

  return template.innerHTML;
}
