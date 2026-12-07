// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type * as vscode from "vscode";

/**
 * What the host hands the page before its bundle runs: the display language,
 * the translations VS Code loaded for the extension, and an optional page
 * script that must run before the shared ones.
 */
export interface WebviewBoot {
  /** The display language of the editor, used for the document's lang attribute. */
  readonly language: string;
  /** The host's translation bundle; absent when the display language is English. */
  readonly bundle: Record<string, string> | undefined;
  /** Page-specific script, run after the translations are installed. */
  readonly script?: string;
}

/**
 * Builds the HTML shell every webview of the extension loads: one content
 * security policy, the shared stylesheets and the page's own scripts. This is
 * the only place that knows the webview's on-disk bundle layout (dist/webview/*).
 *
 * @param webview the webview the HTML is rendered in
 * @param webviewDir the directory of the built webview assets
 * @param joinPath joins path segments onto a uri
 * @param scripts file names of the bundles to load, in order
 * @param boot the display language, the translation bundle and the page script
 * @returns the full HTML document string
 */
export function renderWebviewHtml(
  webview: vscode.Webview,
  webviewDir: vscode.Uri,
  joinPath: (base: vscode.Uri, ...segments: string[]) => vscode.Uri,
  scripts: readonly string[],
  boot: WebviewBoot,
): string {
  const nonce = randomNonce();
  const asset = (name: string) => webview.asWebviewUri(joinPath(webviewDir, name));

  // The page may load only its own bundle: scripts need this render's nonce,
  // images and fonts must come from the webview origin, and every other
  // request — including an agent-authored remote image — is refused.
  const csp = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `font-src ${webview.cspSource}`,
    `img-src ${webview.cspSource} data:`,
    `connect-src ${webview.cspSource}`,
    "base-uri 'none'",
  ].join("; ");

  // Inline the translations as JSON, escaping "<" so no value can close the
  // surrounding script tag. The page's own script follows, so it sees them.
  const l10nJson = JSON.stringify({ bundle: boot.bundle }).replace(/</g, "\\u003c");
  const inline = `window.__OMP_L10N__ = ${l10nJson};${boot.script ?? ""}`;

  // The language is a locale id, but the attribute is escaped all the same.
  const language = boot.language
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

  // Codicon first so the webview stylesheet can override icon defaults.
  return `<!DOCTYPE html>
<html lang="${language}">
<head>
	<meta charset="UTF-8" />
	<meta http-equiv="Content-Security-Policy" content="${csp}" />
	<link rel="stylesheet" href="${asset("codicon.css")}" />
	<link rel="stylesheet" href="${asset("styles.css")}" />
</head>
<body>
	<div id="root"></div>
	<script nonce="${nonce}">${inline}</script>
	${scripts.map((name) => `<script nonce="${nonce}" src="${asset(name)}"></script>`).join("\n\t")}
</body>
</html>`;
}

/**
 * Generates the nonce used for CSP script allowlisting.
 *
 * @returns 32 hex characters as a string
 */
function randomNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);

  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
