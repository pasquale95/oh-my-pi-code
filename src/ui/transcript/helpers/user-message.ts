// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  Marked,
  type MarkedExtension,
  type RendererObject,
  type TokenizerAndRendererExtension,
  type TokenizerObject,
  type TokenizerThis,
  type Tokens,
} from "@oh-my-pi/pi-utils/marked";
import { ISSUE_REFERENCE } from "../../composer/helpers/composer-highlights";
import { matchMention, mentionFilePath } from "../../composer/helpers/highlight-mentions";
import { rawHtmlText, renderMarkdown } from "../rendering/markdown";

/**
 * Escapes text for an HTML text node.
 *
 * @param value the text to escape
 * @returns the escaped text
 */
function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Finds where a raw HTML block ends. Like the lexer, it ends on the line holding its closing tag.
 * Unlike the lexer, a block that never closes ends at a blank line instead of swallowing the
 * rest of the message, and it stops before an editor tag so the attachment is still found.
 *
 * @param src the source starting at the block's first line
 * @returns the length of the block, without its final newline
 */
function htmlBlockLength(src: string): number {
  const name = /^ {0,3}<([A-Za-z][\w-]*)/.exec(src)?.[1];
  const closeAt = src.search(new RegExp(name ? `</${name}>` : "-->", "i"));
  let end: number;
  if (closeAt >= 0) {
    const lineEnd = src.indexOf("\n", closeAt);
    end = lineEnd < 0 ? src.length : lineEnd;
  } else {
    const blank = src.search(HTML_BLOCK_BLANK_RE);
    end = blank < 0 ? src.length : blank;
  }
  const editorTag = src.search(EDITOR_TAG_LINE_RE);

  return editorTag >= 0 && editorTag < end ? editorTag : end;
}

/**
 * Escapes text for a double-quoted HTML attribute value.
 *
 * @param value the text to escape
 * @returns the escaped attribute value
 */
function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/"/g, "&quot;");
}

/**
 * One `<ide_*>` context tag, tokenized as a unit so its body is never
 * parsed as Markdown or chip-ified.
 */
interface IdeTag {
  // Which editor-context tag this is.
  readonly kind: "openedFile" | "selection" | "diagnostics";
  // The file the tag refers to.
  readonly file: string;
  // The tag's `range=L2-L2` attribute, when present.
  readonly range?: string;
  // The raw body the tag wraps.
  readonly body: string;
}

const IDE_TAG_SOURCE = String.raw`<ide_(opened_file|selection|diagnostics)(?:\s+file="([^"]*)")?(?:\s+range=(L\d+-L\d+))?>((?:(?!</ide_\1>)[\s\S])*)</ide_\1>`;
const IDE_TAG_INLINE_RE = new RegExp(`^${IDE_TAG_SOURCE}`);
// A block tag owns its whole line(s); a tag followed by prose is an inline tag instead.
const IDE_TAG_BLOCK_RE = new RegExp(`^${IDE_TAG_SOURCE}[ \\t]*(?:\\n|$)`);
// The CLI's review prompt carries its diff between `<diff>` lines; a body line never starts with `</diff>`.
const DIFF_BLOCK_RE = /^<diff>\n([\s\S]*?)\n<\/diff>[ \t]*(?:\n|$)/;
// The lines the Markdown lexer starts a raw HTML block on.
const HTML_BLOCK_START_RE =
  /^ {0,3}(?:<!--|<(?:script|pre|style|textarea|address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:\s|\/?>))/i;
// A block that never closes ends at a blank line; an editor tag always starts its own block.
const HTML_BLOCK_BLANK_RE = /\n[ \t]*(?:\n|$)/;
const EDITOR_TAG_LINE_RE = /\n(?=<ide_)/;

// Stands in for "no reference confirmed": unvalidated references render as prose.
const NO_PATHS: ReadonlySet<string> = new Set();
// The composer's issue reference, found anywhere for a start hint or only at the current position.
const ISSUE_REFERENCE_ANYWHERE = new RegExp(ISSUE_REFERENCE.source);
const ISSUE_REFERENCE_HERE = new RegExp(`^(?:${ISSUE_REFERENCE.source})`);

/**
 * Reads an editor-context tag out of a tag regex match.
 *
 * @param match the match of `IDE_TAG_SOURCE`
 * @returns the tag
 */
function ideTagFromMatch(match: RegExpExecArray): IdeTag {
  return {
    kind: match[1] === "opened_file" ? "openedFile" : (match[1] as "selection" | "diagnostics"),
    file: match[2] ?? "",
    range: match[3],
    body: match[4] ?? "",
  };
}

/**
 * The file a tag points at, as the host validates it.
 *
 * @param tag the editor-context tag
 * @returns the referenced file path, empty when the tag names none
 */
function tagReference(tag: IdeTag): string {
  return tag.kind === "openedFile" ? tag.body.trim() : tag.file;
}

/**
 * Renders one editor-context tag as inline content: a clickable file
 * chip (data-mention, so the delegated openFile handler picks it up,
 * with the range's start line baked in as `#N`) followed by the tag
 * body — the snippet as inline code, a diagnostic summary as dim note.
 * An unconfirmed file keeps its label but gets no chip.
 *
 * @param tag the extracted tag
 * @param confirmed whether the tag's file is a confirmed file
 * @returns the inline HTML for the tag
 */
function ideTagHtml(tag: IdeTag, confirmed: boolean): string {
  // The mention label carries the first line when a range is present, so a
  // selection reads as file#12 rather than a bare filename.
  const file = tagReference(tag);
  const startLine = /^(?:L(\d+))/.exec(tag.range ?? "")?.[1];
  const mention = startLine ? `${file}#${startLine}` : file;
  const rangeLabel = tag.range ? `:${tag.range}` : "";
  const label = `@${escapeHtml(file)}${escapeHtml(rangeLabel)}`;
  const chip = confirmed
    ? `<span class="omp-mention" data-mention="${escapeAttr(mention)}">${label}</span>`
    : label;

  // Selections keep their snippet inline; diagnostics keep only the note text.
  const body =
    tag.kind === "selection"
      ? `<code class="omp-ide-snippet">${escapeHtml(tag.body.trim())}</code>`
      : tag.kind === "diagnostics"
        ? `<span class="omp-ide-note">${escapeHtml(tag.body.trim())}</span>`
        : "";

  return `<span class="omp-ide-selection">${chip}${body ? ` ${body}` : ""}</span>`;
}

/**
 * Builds the Markdown extension that gives user messages their editor tags,
 * file mentions, command and issue references. All are tokenized by the
 * Markdown lexer itself, so code blocks and code spans never reach them and
 * keep their literal text.
 *
 * @param accept whether a reference counts as a confirmed file; others stay prose
 * @param command the `/command` omp ran for this message, highlighted at its first prose occurrence
 * @returns the extension for one lexer
 */
function userMessageExtension(
  accept: (reference: string) => boolean,
  command?: string,
): MarkedExtension {
  // Struck-through text is lexed as a new source, which hides the `~` before its first character.
  let strikethroughDepth = 0;
  const renderTag = (token: Tokens.Generic): string => {
    const tag = token.tag as IdeTag;
    // An opened-file tag is the auto-attached file's carrier: its card is the display.
    return tag.kind === "openedFile" ? "" : ideTagHtml(tag, accept(tagReference(tag)));
  };
  let commandShown = false;

  /**
   * Tells whether the lexer's current position starts a whitespace-delimited word.
   *
   * @param lexer the tokenizer context exposing the lexed source
   * @param src the source remaining at the current position
   * @returns true at the start of the text or after whitespace, outside a strikethrough's first character
   */
  const startsWord = (lexer: TokenizerThis, src: string): boolean => {
    const previous = lexer.source?.[(lexer.end ?? 0) - src.length - 1];

    return previous === undefined ? strikethroughDepth === 0 : /\s/.test(previous);
  };
  const extensions: TokenizerAndRendererExtension[] = [
    {
      name: "mention",
      level: "inline",
      // Hint where the next candidate begins; the current position is tried by the tokenizer.
      start: (src) => src.indexOf("@", 1),
      tokenizer(this: TokenizerThis, src) {
        if (!src.startsWith("@")) {
          return undefined;
        }
        // The lexer exposes the text before this position, which decides the mention boundary.
        const previous = this.source?.[(this.end ?? 0) - src.length - 1];
        // A `~` is never a CLI boundary, so text that opens a strikethrough holds no mention.
        if (previous === undefined && strikethroughDepth > 0) {
          return undefined;
        }
        const match = matchMention(src, previous);
        if (!match || !accept(mentionFilePath(match.path))) {
          return undefined;
        }

        return { type: "mention", raw: match.raw, path: match.path };
      },
      renderer: (token) =>
        `<span class="omp-mention" data-mention="${escapeAttr(token.path)}">${escapeHtml(token.raw)}</span>`,
    },
    {
      name: "ideTagBlock",
      level: "block",
      start: (src) => src.indexOf("<ide_"),
      tokenizer: (src) => {
        const match = IDE_TAG_BLOCK_RE.exec(src);

        return match
          ? { type: "ideTagBlock", raw: match[0], tag: ideTagFromMatch(match) }
          : undefined;
      },
      renderer: (token) => {
        const html = renderTag(token);

        return html && `<p>${html}</p>\n`;
      },
    },
    // A review prompt's diff renders as a diff code block, so its lines are never Markdown.
    {
      name: "diffBlock",
      level: "block",
      start: (src) => src.indexOf("<diff>"),
      tokenizer: (src) => {
        const match = DIFF_BLOCK_RE.exec(src);

        return match
          ? { type: "code", raw: match[0], lang: "diff", text: match[1] ?? "" }
          : undefined;
      },
    },
    // Raw HTML shows as typed; the block ends where the lexer ends it, except that an editor tag is never swallowed.
    {
      name: "htmlBlock",
      level: "block",
      tokenizer: (src) => {
        if (!HTML_BLOCK_START_RE.test(src)) {
          return undefined;
        }
        const raw = src.slice(0, htmlBlockLength(src));

        return { type: "htmlBlock", raw, text: raw };
      },
      renderer: (token) => `<p>${rawHtmlText(token.text)}</p>\n`,
    },
    {
      name: "ideTagInline",
      level: "inline",
      start: (src) => src.indexOf("<ide_", 1),
      tokenizer: (src) => {
        const match = IDE_TAG_INLINE_RE.exec(src);

        return match
          ? { type: "ideTagInline", raw: match[0], tag: ideTagFromMatch(match) }
          : undefined;
      },
      renderer: renderTag,
    },
    // Issue and pull request references look as they did in the input; nothing is looked up.
    {
      name: "issueReference",
      level: "inline",
      start: (src) => {
        const index = src.slice(1).search(ISSUE_REFERENCE_ANYWHERE);

        return index < 0 ? undefined : index + 1;
      },
      tokenizer(this: TokenizerThis, src) {
        const match = ISSUE_REFERENCE_HERE.exec(src);

        return match && startsWord(this, src)
          ? { type: "issueReference", raw: match[0] }
          : undefined;
      },
      renderer: (token) => `<span class="omp-mention">${escapeHtml(token.raw)}</span>`,
    },
  ];

  // Only the one command omp ran is highlighted, as a whole word.
  if (command) {
    extensions.push({
      name: "command",
      level: "inline",
      start: (src) => {
        const index = src.indexOf(command, 1);

        return index < 0 ? undefined : index;
      },
      tokenizer(this: TokenizerThis, src) {
        if (commandShown || !src.startsWith(command) || /\S/.test(src[command.length] ?? " ")) {
          return undefined;
        }
        if (!startsWord(this, src)) {
          return undefined;
        }
        commandShown = true;

        return { type: "command", raw: command };
      },
      renderer: (token) => `<span class="omp-mention">${escapeHtml(token.raw)}</span>`,
    });
  }

  // Typed as TokenizerObject so the override's `this` is the built-in Tokenizer.
  const tokenizer: TokenizerObject = {
    del(src) {
      // Track the built-in strikethrough while it lexes its own text.
      strikethroughDepth++;
      try {
        return this.del(src);
      } finally {
        strikethroughDepth--;
      }
    },
  };

  // Raw HTML shows as typed: the sanitizer would otherwise drop the tag and sometimes the rest of the message.
  const renderer: RendererObject = { html: ({ text }) => rawHtmlText(text) };

  return { extensions, renderer, tokenizer };
}

/**
 * Lexes a user message and lists its mention and editor-tag tokens in
 * document order.
 *
 * @param text the user message source
 * @param accept whether a reference counts as a confirmed file
 * @returns the mention and tag tokens found in Markdown prose
 */
function messageTokens(text: string, accept: (reference: string) => boolean): Tokens.Generic[] {
  const engine = new Marked(userMessageExtension(accept));
  const found: Tokens.Generic[] = [];
  engine.walkTokens(engine.lexer(text, { gfm: true, breaks: true }), (token) => {
    if (token.type === "mention" || token.type === "ideTagBlock" || token.type === "ideTagInline") {
      found.push(token as Tokens.Generic);
    }
  });

  return found;
}

interface SanitizedHtml {
  // The pre-sanitized markup React injects into the DOM.
  readonly __html: string;
}

/**
 * Builds sanitized HTML for a user message, rendering confirmed mentions and
 * editor context tags as chips without leaking the prompt's pseudo-XML into
 * the display, and highlighting the command omp ran and issue references.
 * Code blocks and code spans are never rewritten.
 *
 * @param text the user message source
 * @param confirmedPaths files known to exist, as listed by `candidateMentionPaths`; none by default
 * @param command the `/command` omp ran for this message, if any
 * @returns sanitized HTML for React's innerHTML prop
 */
export function userMessageHtml(
  text: string,
  confirmedPaths: ReadonlySet<string> = NO_PATHS,
  command?: string,
): SanitizedHtml {
  // Typed newlines are intentional, so each one renders as a line break.
  return {
    __html: renderMarkdown(text, {
      breaks: true,
      extension: userMessageExtension((reference) => confirmedPaths.has(reference), command),
    }),
  };
}

/**
 * Removes trailing attached-file carriers while preserving literal tags in code.
 *
 * @param text the sent prompt, including any appended editor context
 * @returns prompt source without trailing opened-file tags in Markdown prose
 */
export function withoutAttachedFiles(text: string): string {
  // Ordinary prompts need no Markdown parsing.
  if (!text.trimEnd().endsWith("</ide_opened_file>")) {
    return text;
  }

  // Reuse the display tokenizer so code examples never count as attachment carriers.
  const engine = new Marked(userMessageExtension(() => false));
  const tokens = engine.lexer(text, { gfm: true, breaks: true });
  while (tokens.length > 0) {
    const token = tokens.at(-1)!;
    if (
      token.type !== "space" &&
      !(token.type === "ideTagBlock" && token.tag.kind === "openedFile")
    ) {
      break;
    }
    tokens.pop();
  }

  return tokens.map((token) => token.raw).join("");
}

/**
 * Lists every file a user message may reference in Markdown prose: `@path`
 * mentions (without editor suffixes) and editor-tag files. Mentions inside
 * code are not candidates. The host validates these before they render as chips.
 *
 * @param text the user message source
 * @returns distinct candidate file paths in display order
 */
export function candidateMentionPaths(text: string): readonly string[] {
  const candidates = new Set<string>();
  for (const token of messageTokens(text, () => true)) {
    const path = token.type === "mention" ? mentionFilePath(token.path) : tagReference(token.tag);
    if (path) {
      candidates.add(path);
    }
  }

  return [...candidates];
}

/**
 * Lists each distinct confirmed file referenced by a user message in display order.
 *
 * @param text the user message source
 * @param confirmedPaths files known to exist, as listed by `candidateMentionPaths`; none by default
 * @returns referenced paths without editor line-range suffixes
 */
export function attachedFilePaths(
  text: string,
  confirmedPaths: ReadonlySet<string> = NO_PATHS,
): string[] {
  const found = new Set<string>();
  for (const token of messageTokens(text, (reference) => confirmedPaths.has(reference))) {
    // Mention tokens only exist for confirmed files; editor tags check their own file.
    if (token.type === "mention") {
      found.add(mentionFilePath(token.path));
    } else if (token.tag.kind === "openedFile" && confirmedPaths.has(tagReference(token.tag))) {
      found.add(tagReference(token.tag));
    }
  }

  return [...found];
}
