// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

// The package's default build is UMD, whose runtime requires esbuild cannot inline.
import { parse } from "jsonc-parser/lib/esm/main.js";
import type * as vscode from "vscode";
import type { LoggerPort } from "../ports/platform";
import { isRecord } from "../protocol/json";
import type { Disposable } from "../protocol/omp";
import type { EditorSyntaxTheme, SyntaxTokenRule } from "../protocol/webview-messages";
import type { VscodeChatViewAdapter } from "./chat-view";
import type { VscodeEnv } from "./vscode-env";

// A theme can include a parent theme; a cycle or an unusually deep chain stops here.
const MAX_INCLUDE_DEPTH = 8;

/** The syntax colors one theme file contributes, merged with the themes it includes. */
interface ThemeFileColors {
  foreground?: string;
  tokenColors: SyntaxTokenRule[];
}

/**
 * Keeps the chat's code highlighting on the syntax colors of the editor theme.
 * VS Code gives webviews the workbench colors but not the token colors, so this
 * reads the theme file the page names. The page names the theme it is styled with,
 * which includes a theme previewed in the theme picker before it is saved.
 */
export class EditorThemeInteractions implements Disposable {
  readonly #subscription: Disposable;
  #latestRead = 0;

  /**
   * Answers every theme request from the chat view.
   *
   * @param env the VS Code API adapter
   * @param logger where unreadable theme files are reported
   * @param chatView the view that asks for and receives the colors
   */
  constructor(
    private readonly env: VscodeEnv,
    private readonly logger: LoggerPort,
    private readonly chatView: VscodeChatViewAdapter,
  ) {
    this.#subscription = chatView.onIntent((intent) => {
      if (intent.kind === "syntaxThemeRequest") {
        void this.#refresh(intent.themeId);
      }
    });
  }

  /**
   * Stops answering theme requests.
   */
  dispose(): void {
    this.#subscription.dispose();
  }

  /**
   * Reads a theme and sends its colors, unless a newer request arrived meanwhile.
   *
   * @param themeId the requested theme's settings id
   * @returns resolves once the colors were sent or dropped as stale
   */
  async #refresh(themeId: string): Promise<void> {
    const read = ++this.#latestRead;
    const theme = await this.#readTheme(themeId);
    if (read === this.#latestRead) {
      this.chatView.post({ kind: "syntaxTheme", theme });
    }
  }

  /**
   * Reads the syntax colors of a theme, falling back to the active light or dark type alone.
   *
   * @param themeId the theme's settings id
   * @returns the theme's token rules, or only its type when the file cannot be read
   */
  async #readTheme(themeId: string): Promise<EditorSyntaxTheme> {
    // The webview picks bundled colors from the type when no rules arrive.
    const { kind } = this.env.window.activeColorTheme;
    const { Light, HighContrastLight } = this.env.ColorThemeKind;
    const type = kind === Light || kind === HighContrastLight ? "light" : "dark";
    const file = this.#findThemeFile(themeId);
    if (!file) {
      return { type };
    }

    // A broken or unsupported theme file costs only the exact colors, never the view.
    try {
      const colors = await this.#readThemeFile(file, 0);

      return colors ? { type, ...colors } : { type };
    } catch (error) {
      this.logger.warn(`Could not read the syntax colors of the editor theme: ${String(error)}`);

      return { type };
    }
  }

  /**
   * Finds the file of an installed theme. Only contributed themes match, so the
   * page's untrusted id can never name an arbitrary file.
   *
   * @param themeId the theme's settings id: its id, or its label when it has none
   * @returns the theme file, or undefined when no installed theme matches
   */
  #findThemeFile(themeId: string): vscode.Uri | undefined {
    for (const extension of this.env.extensions.all) {
      const themes: unknown = extension.packageJSON?.contributes?.themes;
      const match = Array.isArray(themes)
        ? themes.find(
            (theme) =>
              isRecord(theme) &&
              (theme.id ?? theme.label) === themeId &&
              typeof theme.path === "string",
          )
        : undefined;
      if (match) {
        return this.env.Uri.joinPath(extension.extensionUri, match.path);
      }
    }

    return undefined;
  }

  /**
   * Reads a theme file and the themes it includes, parent rules first so the file's own rules win.
   *
   * @param file the theme file
   * @param depth how many includes led to this file
   * @returns the merged colors, or undefined when the file is not a JSON theme
   */
  async #readThemeFile(file: vscode.Uri, depth: number): Promise<ThemeFileColors | undefined> {
    const theme: unknown = parse(
      new TextDecoder().decode(await this.env.workspace.fs.readFile(file)),
    );
    if (!isRecord(theme)) {
      return undefined;
    }
    // shortcut: rules kept in a separate .tmTheme file are not read; such themes use the bundled colors.
    if (theme.tokenColors !== undefined && !Array.isArray(theme.tokenColors)) {
      return undefined;
    }

    // An included parent supplies the rules and colors this file does not override.
    const parent =
      typeof theme.include === "string" && depth < MAX_INCLUDE_DEPTH
        ? await this.#readThemeFile(this.env.Uri.joinPath(file, "..", theme.include), depth + 1)
        : { tokenColors: [] };
    if (!parent) {
      return undefined;
    }
    const foreground = isRecord(theme.colors) ? theme.colors["editor.foreground"] : undefined;
    const rules = (theme.tokenColors ?? []).filter(
      (rule): rule is SyntaxTokenRule => isRecord(rule) && isRecord(rule.settings),
    );

    return {
      foreground: typeof foreground === "string" ? foreground : parent.foreground,
      tokenColors: [...parent.tokenColors, ...rules],
    };
  }
}
