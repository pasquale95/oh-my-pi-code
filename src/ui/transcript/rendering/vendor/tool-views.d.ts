// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

// tool-views.js is the prebuilt renderer that omp ships in its npm package
// (`@oh-my-pi/pi-coding-agent/dist/tool-views.js`); the build copies it.
// It is a self-contained IIFE: no import, just a <script> side effect that
// registers the <omp-tool-view> custom element.

export interface OmpToolViewData {
  name: string;
  args?: unknown;
  /**
   * A ToolResult: `{ content: (TextContent | ImageContent)[]; isError?: boolean; details?: unknown }`.
   * The views iterate `content` directly, so any other shape throws while rendering.
   */
  result?: unknown;
  /**
   * Output streamed so far, as plain text — the views string-replace it unchecked.
   */
  partial?: string;
  running?: boolean;
  host?: unknown;
  defaultOpen?: boolean;
}

export interface OmpToolViewElement extends HTMLElement {
  data: OmpToolViewData;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      "omp-tool-view": React.DetailedHTMLProps<
        React.HTMLAttributes<OmpToolViewElement>,
        OmpToolViewElement
      >;
    }
  }
}
