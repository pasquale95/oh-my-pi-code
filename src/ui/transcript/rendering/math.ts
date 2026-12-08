// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { MarkedExtension, Tokens } from "@oh-my-pi/pi-utils/marked";
import {
  mathBlockInContext,
  mathSpanInContext,
  mathStartIndex,
} from "@oh-my-pi/pi-utils/math-delimiters";
import DOMPurify from "dompurify";
import { renderToString } from "katex";

// Only MathML survives, so KaTeX's wrapper and error spans leave their text and nothing else.
// The annotation keeps the TeX source for copying; MathML renders only the first child of semantics.
// MathML elements may carry links and styles, so those are refused here, not only by KaTeX's `trust: false`.
const MATH_POLICY = {
  USE_PROFILES: { mathMl: true },
  ADD_TAGS: ["semantics", "annotation"],
  FORBID_ATTR: ["href", "xlink:href", "style", "class"],
};

/**
 * Sanitizes KaTeX's MathML output before it reaches the page. The policy keeps
 * MathML elements and their layout attributes and nothing that links or styles.
 *
 * @param mathml the markup KaTeX produced for one formula
 * @returns the sanitized MathML
 */
export function sanitizeMathml(mathml: string): string {
  return DOMPurify.sanitize(mathml, MATH_POLICY);
}

/**
 * Renders a math token as a placeholder that holds its escaped TeX source. The
 * placeholder is typeset only after the page sanitizer ran, so the shared
 * sanitizer never has to admit MathML.
 *
 * @param token the token produced by one of the math tokenizers
 * @returns the placeholder markup, or false for any other token
 */
function renderPlaceholder(token: Tokens.Generic): string | false {
  if (token.type !== "math" || typeof token.text !== "string") {
    return false;
  }
  const text = token.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const className = token.display ? ` class="omp-math-display"` : "";

  return `<omp-math${className}>${text}</omp-math>`;
}

/**
 * Finds LaTeX math in Markdown: `$…$` and `\(…\)` inline, `$$…$$` and `\[…\]`
 * in display mode, plus own-line `$$` and `\[` blocks. The delimiters come from
 * omp's shared grammar, so the chat and the omp terminal agree on what is math.
 */
export const mathExtension: MarkedExtension = {
  extensions: [
    {
      name: "math",
      level: "block",
      tokenizer(source) {
        const block = mathBlockInContext(this, source);
        if (!block) {
          return undefined;
        }

        return { type: "math", raw: block.raw, text: block.body, display: true };
      },
      renderer: renderPlaceholder,
    },
    {
      name: "math",
      level: "inline",
      startFrom: mathStartIndex,
      tokenizer(source) {
        const span = mathSpanInContext(this, source);
        // A backtick between the delimiters means prose that only looks like math (`$x `code` y$`); KaTeX would print an error for it.
        if (!span || span.body.includes("`")) {
          return undefined;
        }

        return {
          type: "math",
          raw: source.slice(0, span.end),
          text: span.body,
          display: span.display,
        };
      },
      renderer: renderPlaceholder,
    },
  ],
};

/**
 * Typesets every math placeholder under `root` as native MathML. `trust: false`
 * keeps KaTeX from emitting links, classes and images, and each result is then
 * sanitized on its own. Math KaTeX cannot handle keeps its source text.
 *
 * @param root the sanitized markdown, still detached from the page
 */
export function typesetMath(root: ParentNode): void {
  for (const placeholder of root.querySelectorAll("omp-math")) {
    // KaTeX reports most errors inline; the rest, such as a macro expansion limit, throw.
    try {
      const mathml = renderToString(placeholder.textContent, {
        displayMode: placeholder.classList.contains("omp-math-display"),
        output: "mathml",
        throwOnError: false,
        strict: false,
        trust: false,
      });
      placeholder.innerHTML = sanitizeMathml(mathml);
    } catch {
      // The escaped source already in the placeholder stays as it is.
    }
  }
}
