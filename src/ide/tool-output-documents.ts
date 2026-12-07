// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { randomUUID } from "node:crypto";
import type * as vscode from "vscode";
import type { Disposable } from "../protocol/omp";
import type { VscodeEnv } from "./vscode-env";

const TOOL_OUTPUT_SCHEME = "omp-tool-output";

/**
 * Serves tool outputs as read-only virtual documents. One instance serves the
 * whole window, because VS Code allows one provider per scheme and an output
 * tab belongs to the window rather than to one conversation.
 */
export class ToolOutputDocuments implements Disposable {
  readonly #texts = new Map<string, string>();
  #provider?: vscode.Disposable;
  #closeSubscription?: vscode.Disposable;

  /**
   * Creates the document store; VS Code registrations wait for the first output.
   *
   * @param env the VS Code facade
   */
  constructor(private readonly env: VscodeEnv) {}

  /**
   * Opens an immutable snapshot in a persistent editor tab.
   *
   * @param title descriptive filename for the snapshot tab
   * @param content complete output text captured at open time
   */
  async open(title: string, content: string): Promise<void> {
    this.#ensureProvider();
    const uri = this.env.Uri.parse(
      `${TOOL_OUTPUT_SCHEME}:/${encodeURIComponent(title)}?${randomUUID()}`,
    );
    const key = uri.toString();
    this.#texts.set(key, content);
    try {
      await this.env.window.showTextDocument(uri, { preview: false });
    } catch (error) {
      this.#texts.delete(key);
      throw error;
    }
  }

  /**
   * @param uri a document URI
   * @returns whether the URI belongs to the virtual tool-output provider
   */
  isToolOutputUri(uri: vscode.Uri): boolean {
    return uri.scheme === TOOL_OUTPUT_SCHEME;
  }

  /**
   * Releases virtual-document content and VS Code subscriptions.
   */
  dispose(): void {
    this.#texts.clear();
    this.#provider?.dispose();
    this.#closeSubscription?.dispose();
  }

  /**
   * Registers the provider only when an output is first requested.
   */
  #ensureProvider(): void {
    if (this.#provider) {
      return;
    }

    this.#provider = this.env.workspace.registerTextDocumentContentProvider(TOOL_OUTPUT_SCHEME, {
      provideTextDocumentContent: (uri) => this.#texts.get(uri.toString()),
    });
    this.#closeSubscription = this.env.workspace.onDidCloseTextDocument((document) => {
      if (this.isToolOutputUri(document.uri)) {
        this.#texts.delete(document.uri.toString());
      }
    });
  }
}
