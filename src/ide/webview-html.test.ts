// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import type * as vscode from "vscode";
import { renderWebviewHtml } from "./webview-html";

/** A webview triple that resolves every asset against a fixed origin. */
const webview = {
  cspSource: "vscode-webview://test",
  asWebviewUri: (uri: vscode.Uri) => uri,
} as unknown as vscode.Webview;

/** Joins path segments onto a fake extension uri. */
const joinPath = (_base: vscode.Uri, ...segments: string[]) => segments.join("/") as never;

describe("renderWebviewHtml", () => {
  test("takes the document language and the translations from the boot object", () => {
    const html = renderWebviewHtml(webview, "webview" as never, joinPath, ["main.js"], {
      language: "it",
      bundle: { Send: "Invia" },
      script: "window.__OMP_SETTINGS__ = {};",
    });

    expect(html).toContain('<html lang="it">');
    expect(html).toContain('"Invia"');
    // The page script runs after the translations, so the page sees them.
    expect(html.indexOf("__OMP_L10N__")).toBeLessThan(html.indexOf("__OMP_SETTINGS__"));
  });

  test("escapes a translation that would close the script tag", () => {
    const html = renderWebviewHtml(webview, "webview" as never, joinPath, ["main.js"], {
      language: "en",
      bundle: { Send: "</script><img onerror=x>" },
    });

    expect(html).not.toContain("</script><img");
    expect(html).toContain("\\u003c/script>");
  });

  test("escapes the language attribute", () => {
    const html = renderWebviewHtml(webview, "webview" as never, joinPath, [], {
      language: '"><script>',
      bundle: undefined,
    });

    expect(html).toContain('<html lang="&quot;&gt;&lt;script&gt;">');
  });

  test("still emits the boot script when the user reads English", () => {
    const html = renderWebviewHtml(webview, "webview" as never, joinPath, ["settings.js"], {
      language: "en",
      bundle: undefined,
    });

    expect(html).toContain("window.__OMP_L10N__ = {};");
    expect(html).toContain('src="settings.js"');
  });
});
