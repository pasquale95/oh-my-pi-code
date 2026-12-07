// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { type ReactNode, useLayoutEffect, useRef } from "react";
import "../../transcript/rendering/mermaid";
import type { AskItem } from "../helpers/ask-items";

type Blocks = NonNullable<AskItem["context"]>;
type Spans = Extract<Blocks[number], { kind: "text" }>["spans"];

/**
 * Renders runs of inline text with the emphasis the form gave them.
 *
 * @param props the runs to draw
 * @returns the styled text
 */
export function FormSpans({ spans }: { readonly spans: Spans }): ReactNode {
  return spans.map((span, index) =>
    span.style === "code" ? (
      <code key={index}>{span.text}</code>
    ) : span.style === "strong" ? (
      <strong key={index}>{span.text}</strong>
    ) : span.style === "em" ? (
      <em key={index}>{span.text}</em>
    ) : span.style === "mark" ? (
      <mark key={index} className="omp-form-mark">
        {span.text}
      </mark>
    ) : (
      span.text
    ),
  );
}

/**
 * Renders a Mermaid diagram with the transcript's diagram element, which shows
 * the source until the diagram is drawn and keeps it when drawing fails. The
 * element rewrites its own children, so it is mounted outside React's tree.
 *
 * @param props the diagram source
 * @returns the host the diagram is mounted in
 */
function MermaidBlock({ source }: { readonly source: string }): ReactNode {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Build the same markup the transcript renders for a mermaid fence.
    const code = document.createElement("code");
    code.className = "language-mermaid";
    code.textContent = source;
    const pre = document.createElement("pre");
    pre.append(code);
    const diagram = document.createElement("omp-mermaid");
    diagram.append(pre);
    host.current?.replaceChildren(diagram);
  }, [source]);

  return <div ref={host} />;
}

/**
 * Renders the content a form shows around a question: paragraphs, headings,
 * lists, tables, preformatted text, Mermaid diagrams and inline images. Images are always
 * `data:` URLs prepared by the host, so nothing remote is loaded.
 *
 * @param props the blocks of one field
 * @returns the context blocks in document order
 */
export function FormContext({ blocks }: { readonly blocks: Blocks }): ReactNode {
  return (
    <div className="omp-ask-form-context">
      {blocks.map((block, index) => {
        switch (block.kind) {
          case "text":
            return (
              <p key={index} data-heading={block.heading}>
                <FormSpans spans={block.spans} />
              </p>
            );
          case "list": {
            const List = block.ordered ? "ol" : "ul";

            return (
              <List key={index}>
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex}>
                    <FormSpans spans={item} />
                  </li>
                ))}
              </List>
            );
          }
          case "pre":
            return <pre key={index}>{block.text}</pre>;
          case "table":
            return (
              <table key={index}>
                <tbody>
                  {block.rows.map((row, rowIndex) => {
                    const Cell = rowIndex < block.headerRows ? "th" : "td";

                    return (
                      <tr key={rowIndex}>
                        {row.map((cell, cellIndex) => (
                          <Cell key={cellIndex}>
                            <FormSpans spans={cell} />
                          </Cell>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            );
          case "image":
            return <img key={index} src={block.src} alt={block.alt} />;
          case "mermaid":
            return <MermaidBlock key={index} source={block.source} />;
        }
      })}
    </div>
  );
}
