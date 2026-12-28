// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useSyncExternalStore } from "react";
import {
  createHighlighterCoreSync,
  type HighlighterCore,
  type ThemeRegistration,
  type ThemedToken,
} from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import c from "shiki/langs/c.mjs";
import cpp from "shiki/langs/cpp.mjs";
import csharp from "shiki/langs/csharp.mjs";
import css from "shiki/langs/css.mjs";
import diff from "shiki/langs/diff.mjs";
import go from "shiki/langs/go.mjs";
import graphql from "shiki/langs/graphql.mjs";
import html from "shiki/langs/html.mjs";
import ini from "shiki/langs/ini.mjs";
import java from "shiki/langs/java.mjs";
import javascript from "shiki/langs/javascript.mjs";
import json from "shiki/langs/json.mjs";
import json5 from "shiki/langs/json5.mjs";
import jsonc from "shiki/langs/jsonc.mjs";
import jsx from "shiki/langs/jsx.mjs";
import kotlin from "shiki/langs/kotlin.mjs";
import less from "shiki/langs/less.mjs";
import lua from "shiki/langs/lua.mjs";
import make from "shiki/langs/make.mjs";
import markdown from "shiki/langs/markdown.mjs";
import objectiveC from "shiki/langs/objective-c.mjs";
import objectiveCpp from "shiki/langs/objective-cpp.mjs";
import perl from "shiki/langs/perl.mjs";
import php from "shiki/langs/php.mjs";
import python from "shiki/langs/python.mjs";
import r from "shiki/langs/r.mjs";
import ruby from "shiki/langs/ruby.mjs";
import rust from "shiki/langs/rust.mjs";
import scss from "shiki/langs/scss.mjs";
import shellscript from "shiki/langs/shellscript.mjs";
import shellsession from "shiki/langs/shellsession.mjs";
import sql from "shiki/langs/sql.mjs";
import swift from "shiki/langs/swift.mjs";
import toml from "shiki/langs/toml.mjs";
import tsx from "shiki/langs/tsx.mjs";
import typescript from "shiki/langs/typescript.mjs";
import vb from "shiki/langs/vb.mjs";
import wasm from "shiki/langs/wasm.mjs";
import xml from "shiki/langs/xml.mjs";
import xsl from "shiki/langs/xsl.mjs";
import yaml from "shiki/langs/yaml.mjs";
import type { EditorSyntaxTheme } from "../../../protocol/webview-messages";

// VS Code's own grammars for the languages agents write most, with their aliases such as bash or ts.
const LANGUAGES = [
  c,
  cpp,
  csharp,
  css,
  diff,
  go,
  graphql,
  html,
  ini,
  java,
  javascript,
  json,
  json5,
  jsonc,
  jsx,
  kotlin,
  less,
  lua,
  make,
  markdown,
  objectiveC,
  objectiveCpp,
  perl,
  php,
  python,
  r,
  ruby,
  rust,
  scss,
  shellscript,
  shellsession,
  sql,
  swift,
  tsx,
  toml,
  typescript,
  vb,
  wasm,
  xml,
  xsl,
  yaml,
].flat();

// Fence labels that earlier replies use but the grammars do not name, mapped to the grammar that fits.
const LANGUAGE_ALIASES: Record<string, string> = {
  atom: "xml",
  cc: "cpp",
  cxx: "cpp",
  gemspec: "ruby",
  golang: "go",
  gyp: "python",
  h: "c",
  "h++": "cpp",
  hh: "cpp",
  hpp: "cpp",
  hxx: "cpp",
  ipython: "python",
  irb: "ruby",
  jsp: "java",
  ktm: "kotlin",
  ktx: "kotlin",
  mak: "make",
  mk: "make",
  mkd: "markdown",
  mkdown: "markdown",
  mm: "objective-cpp",
  "obj-c": "objective-c",
  "obj-c++": "objective-cpp",
  "objective-c++": "objective-cpp",
  objectivec: "objective-c",
  patch: "diff",
  "php-template": "php",
  pl: "perl",
  plist: "xml",
  pluto: "lua",
  pm: "perl",
  podspec: "ruby",
  pycon: "python",
  "python-repl": "python",
  rss: "xml",
  svg: "xml",
  thor: "ruby",
  vbnet: "vb",
  wsf: "xml",
  xhtml: "xml",
  xjb: "xml",
  xsd: "xml",
};

// Colors that follow the workbench theme, for when the editor theme's rules cannot be read,
// for example in a remote workspace whose theme is installed only on the local machine.
const FALLBACK_THEME_NAME = "omp-fallback";
const FALLBACK_THEME: ThemeRegistration = {
  name: FALLBACK_THEME_NAME,
  type: "dark",
  colors: { "editor.foreground": "var(--omp-fg)" },
  tokenColors: [
    {
      scope: ["comment", "punctuation.definition.comment"],
      settings: { foreground: "var(--omp-syntax-comment)" },
    },
    { scope: ["keyword", "storage"], settings: { foreground: "var(--omp-syntax-keyword)" } },
    { scope: "string", settings: { foreground: "var(--omp-syntax-string)" } },
    { scope: "constant.numeric", settings: { foreground: "var(--omp-syntax-number)" } },
    { scope: "constant.language", settings: { foreground: "var(--omp-syntax-literal)" } },
    {
      scope: ["entity.name.function", "support.function"],
      settings: { foreground: "var(--omp-syntax-function)" },
    },
    {
      scope: ["entity.name.type", "entity.name.class", "support.type", "support.class"],
      settings: { foreground: "var(--omp-syntax-type)" },
    },
    {
      scope: ["variable", "entity.name.variable"],
      settings: { foreground: "var(--omp-syntax-variable)" },
    },
    { scope: "markup.inserted", settings: { foreground: "var(--omp-ok-fg)" } },
    { scope: "markup.deleted", settings: { foreground: "var(--omp-error-fg)" } },
  ],
};

// Shiki keeps the first theme loaded under a name, so each editor theme gets a new one.
const EDITOR_THEME_PREFIX = "omp-editor-";
// Colors become CSS only as plain hex values or as the page's own color variables.
const SAFE_COLOR = /^(#[0-9a-f]{3,8}|var\(--omp-[a-z-]+\))$/i;
// Shiki's font style bits.
const ITALIC = 1;
const BOLD = 2;
const UNDERLINE = 4;

// One highlighter for the page, built on first use so a chat without code never pays for it.
let highlighter: HighlighterCore | undefined;
// The editor theme the host sent last, and the Shiki theme it resolved to once applied.
let editorTheme: EditorSyntaxTheme | undefined;
let themeName: string | undefined;
// Each color and font style gets one class, styled by a sheet that is rebuilt per theme.
const colorClasses = new Map<string, string>();
let colorSheet: HTMLStyleElement | undefined;
// Renderers re-highlight when the revision changes.
let revision = 0;
const listeners = new Set<() => void>();

/** A piece of code in one color. */
export interface HighlightedToken {
  readonly text: string;
  // The class that carries the color, unless the theme's color is not usable.
  readonly className: string | undefined;
}

/**
 * Highlights code like {@link highlightLines}, as escaped text in spans whose classes carry the
 * colors, because the sanitizer strips inline styles.
 *
 * @param code the source code to highlight
 * @param language a language name or alias that {@link isHighlightable} accepts
 * @returns HTML for the inside of a code element
 */
export function highlightCode(code: string, language: string): string {
  return highlightLines(code, language)
    .map((line) => line.map(tokenHtml).join(""))
    .join("\n");
}

/**
 * Highlights code with VS Code's grammar for the language and the active editor theme's colors.
 *
 * @param code the source code to highlight
 * @param language a language name or alias that {@link isHighlightable} accepts
 * @returns the colored pieces of each line
 */
export function highlightLines(code: string, language: string): HighlightedToken[][] {
  // A malformed editor theme costs only its exact colors: drop its rules and use the fallback.
  let tokens: ThemedToken[][];
  try {
    tokens = loadHighlighter().codeToTokens(code, { lang: language, theme: activeTheme() }).tokens;
  } catch (error) {
    if (!editorTheme?.tokenColors) {
      throw error;
    }
    editorTheme = { type: editorTheme.type };
    themeName = undefined;
    tokens = loadHighlighter().codeToTokens(code, { lang: language, theme: activeTheme() }).tokens;
  }

  return tokens.map((line) =>
    line.map((token) => ({
      text: token.content,
      className: colorClass(token.color, token.fontStyle ?? 0),
    })),
  );
}

/**
 * Reports whether a grammar for the language is bundled.
 *
 * @param language a language name or alias, such as the info string of a fenced code block
 * @returns true when {@link highlightCode} can color the language
 */
export function isHighlightable(language: string): boolean {
  return loadHighlighter().getLoadedLanguages().includes(language);
}

/**
 * Switches highlighting to a new editor theme and asks every renderer to highlight again.
 *
 * @param theme the syntax colors of the active editor theme
 */
export function setSyntaxTheme(theme: EditorSyntaxTheme): void {
  editorTheme = theme;
  themeName = undefined;
  revision++;
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Subscribes a component to theme changes.
 *
 * @returns a number that changes whenever highlighted code must be rendered again
 */
export function useSyntaxThemeRevision(): number {
  return useSyncExternalStore(subscribe, () => revision);
}

/**
 * Registers a theme change listener.
 *
 * @param listener called after each theme change
 * @returns the unsubscriber
 */
function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

/**
 * Returns the page's highlighter, creating it on first use.
 *
 * @returns the highlighter with every bundled grammar loaded
 */
function loadHighlighter(): HighlighterCore {
  // The JavaScript regex engine avoids WebAssembly, which the page's script policy forbids.
  highlighter ??= createHighlighterCoreSync({
    themes: [FALLBACK_THEME],
    langs: LANGUAGES,
    langAlias: LANGUAGE_ALIASES,
    engine: createJavaScriptRegexEngine(),
  });

  return highlighter;
}

/**
 * Resolves the Shiki theme for the current editor theme, loading it on first use.
 *
 * @returns the name of the theme to highlight with
 */
function activeTheme(): string {
  if (themeName) {
    return themeName;
  }

  // The previous theme's classes no longer describe the colors in use.
  colorClasses.clear();
  if (colorSheet) {
    colorSheet.textContent = "";
  }

  // The editor's rules win; without them, colors that follow the workbench theme stand in.
  let name = FALLBACK_THEME_NAME;
  if (editorTheme?.tokenColors) {
    name = `${EDITOR_THEME_PREFIX}${revision}`;
    loadHighlighter().loadThemeSync({
      name,
      type: editorTheme.type,
      colors: editorTheme.foreground ? { "editor.foreground": editorTheme.foreground } : {},
      tokenColors: [...editorTheme.tokenColors],
    });
  }
  themeName = name;

  return name;
}

/**
 * Renders one token as escaped text, wrapped in its color class when the color is usable.
 *
 * @param token the colored piece of code
 * @returns the token's HTML
 */
function tokenHtml({ text, className }: HighlightedToken): string {
  const escaped = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

  return className ? `<span class="${className}">${escaped}</span>` : escaped;
}

/**
 * Returns the class for a color and font style, adding its rule to the page's color sheet once.
 *
 * @param color the token's theme color
 * @param fontStyle the token's font style bits
 * @returns the class name, or undefined when the color is not safe to use as CSS
 */
function colorClass(color: string | undefined, fontStyle: number): string | undefined {
  if (!color || !SAFE_COLOR.test(color)) {
    return undefined;
  }
  const key = `${color} ${fontStyle}`;
  const existing = colorClasses.get(key);
  if (existing) {
    return existing;
  }

  // Build the rule from the validated color and the style bits alone.
  const className = `omp-tk-${colorClasses.size}`;
  const declarations = [`color:${color}`];
  if (fontStyle & ITALIC) {
    declarations.push("font-style:italic");
  }
  if (fontStyle & BOLD) {
    declarations.push("font-weight:bold");
  }
  if (fontStyle & UNDERLINE) {
    declarations.push("text-decoration:underline");
  }

  // One style element holds every color rule of the current theme.
  if (!colorSheet) {
    colorSheet = document.createElement("style");
    document.head.append(colorSheet);
  }
  colorSheet.textContent += `.${className}{${declarations.join(";")}}\n`;
  colorClasses.set(key, className);

  return className;
}
