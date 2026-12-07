// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { candidateMentionPaths, userMessageHtml } from "./user-message";

/**
 * Renders user-message HTML into a detached container.
 *
 * @param html the HTML to parse
 * @returns the container holding the parsed markup
 */
function parse(html: string): HTMLElement {
  const container = document.createElement("div");
  container.innerHTML = html;

  return container;
}

/**
 * Lists the navigation references of every chip in a container.
 *
 * @param container the rendered message
 * @returns each chip's `data-mention` value
 */
function chips(container: HTMLElement): (string | null)[] {
  return Array.from(container.querySelectorAll("[data-mention]"), (node) =>
    node.getAttribute("data-mention"),
  );
}

describe("user context transformations", () => {
  test("preserves selection source as text without parsing its mentions or HTML", async () => {
    const { userMessageHtml } = await import("./user-message");
    const source = '<img src=x onerror="alert(1)"> @private.ts & value';
    const html = userMessageHtml(
      `<ide_selection file="source.ts" range=L2-L4>${source}</ide_selection>`,
      new Set(["source.ts", "private.ts"]),
    );
    const container = parse(html.__html);

    // Source code must not become executable markup or extra file chips.
    expect(container.querySelector("code")?.textContent).toBe(source);
    expect(container.querySelector("img")).toBeNull();
    expect(chips(container)).toEqual(["source.ts#2"]);
  });

  test("renders an editor tag without a chip until its file is confirmed", async () => {
    const { userMessageHtml } = await import("./user-message");
    const source = '<ide_selection file="source.ts" range=L2-L4>x</ide_selection>';

    expect(chips(parse(userMessageHtml(source).__html))).toEqual([]);
    expect(userMessageHtml(source).__html).toContain("@source.ts:L2-L4");
  });

  test("removes opened-file carriers while retaining deduplicated attachments", async () => {
    const { attachedFilePaths, userMessageHtml } = await import("./user-message");
    const source =
      "explain <ide_opened_file>src/app.ts</ide_opened_file> and @src/app.ts:L2-L4 with @README.md";
    const confirmed = new Set(["src/app.ts", "README.md"]);

    expect(attachedFilePaths(source, confirmed)).toEqual(["src/app.ts", "README.md"]);
    expect(attachedFilePaths(source)).toEqual([]);
    expect(userMessageHtml(source, confirmed).__html).not.toContain("ide_opened_file");
  });

  test("ends a closed raw HTML block on its closing line so Markdown after it still renders", () => {
    const container = parse(userMessageHtml("<div>\nx\n</div>\n# Next").__html);
    expect(container.querySelector("h1")?.textContent).toBe("Next");
    expect(container.querySelector(".omp-raw-html")?.textContent).toBe("<div>\nx\n</div>");
  });

  test("keeps single newlines as line breaks", async () => {
    const { userMessageHtml } = await import("./user-message");
    expect(userMessageHtml("first\nsecond").__html).toContain("first<br>second");
  });
});

describe("mentions in Markdown", () => {
  test("renders only confirmed prose mentions as chips and keeps the original text", async () => {
    const { userMessageHtml } = await import("./user-message");
    const source = "see @README.md and @missing.ts";

    // Unconfirmed references stay plain text.
    expect(userMessageHtml(source).__html).not.toContain("omp-mention");

    const container = parse(userMessageHtml(source, new Set(["README.md"])).__html);
    expect(chips(container)).toEqual(["README.md"]);
    expect(container.textContent?.trim()).toBe(source);
  });

  test("keeps the line suffix in the navigation reference but checks the bare path", async () => {
    const { userMessageHtml } = await import("./user-message");
    const container = parse(
      userMessageHtml("open @src/app.ts:L2-L4 and @src/b.ts#9", new Set(["src/app.ts", "src/b.ts"]))
        .__html,
    );

    expect(chips(container)).toEqual(["src/app.ts:L2-L4", "src/b.ts#9"]);
  });

  test("supports quoted paths with spaces and several workspace roots", async () => {
    const { attachedFilePaths, userMessageHtml } = await import("./user-message");
    const source = '@"/repo-a/My Dir/a.ts" @/repo-b/src/b.ts';
    const confirmed = new Set(["/repo-a/My Dir/a.ts", "/repo-b/src/b.ts"]);

    expect(chips(parse(userMessageHtml(source, confirmed).__html))).toEqual([
      "/repo-a/My Dir/a.ts",
      "/repo-b/src/b.ts",
    ]);
    expect(attachedFilePaths(source, confirmed)).toEqual([
      "/repo-a/My Dir/a.ts",
      "/repo-b/src/b.ts",
    ]);
  });

  test("never treats an email address as a mention", async () => {
    const { candidateMentionPaths, userMessageHtml } = await import("./user-message");

    expect(candidateMentionPaths("write to vpc@issuer.com")).toEqual([]);
    expect(
      userMessageHtml("write to vpc@issuer.com", new Set(["issuer.com"])).__html,
    ).not.toContain("omp-mention");
  });

  test("an @ that opens struck-through text is not a mention, as in the CLI", async () => {
    const { candidateMentionPaths, userMessageHtml } = await import("./user-message");
    const confirmed = new Set(["a.ts"]);

    // A `~` before the `@` is not a boundary; a space inside the strikethrough still is.
    expect(candidateMentionPaths("x~~@a.ts~~")).toEqual([]);
    expect(userMessageHtml("x~~@a.ts~~", confirmed).__html).not.toContain("omp-mention");
    expect(candidateMentionPaths("~~see @a.ts~~ and **@b.ts**")).toEqual(["a.ts"]);
    expect(
      parse(userMessageHtml("x~~@a.ts~~", confirmed).__html).querySelector("del"),
    ).not.toBeNull();
  });

  test("leaves a fenced mention as literal code", async () => {
    const { attachedFilePaths, candidateMentionPaths, userMessageHtml } =
      await import("./user-message");
    const source = "```\n@README.md\n```";
    const confirmed = new Set(["README.md"]);
    const container = parse(userMessageHtml(source, confirmed).__html);

    expect(container.querySelector("code")?.textContent).toBe("@README.md\n");
    expect(container.querySelector("[data-mention]")).toBeNull();
    expect(candidateMentionPaths(source)).toEqual([]);
    expect(attachedFilePaths(source, confirmed)).toEqual([]);
  });

  test("leaves inline code and indented code as literal text", async () => {
    const { candidateMentionPaths, userMessageHtml } = await import("./user-message");
    const confirmed = new Set(["README.md"]);

    const inline = parse(userMessageHtml("run `@README.md` now", confirmed).__html);
    expect(inline.querySelector("code")?.textContent).toBe("@README.md");
    expect(inline.querySelector("[data-mention]")).toBeNull();

    const indented = parse(userMessageHtml("    @README.md\n", confirmed).__html);
    expect(indented.querySelector("code")?.textContent).toBe("@README.md\n");
    expect(indented.querySelector("[data-mention]")).toBeNull();

    expect(candidateMentionPaths("run `@README.md` now\n\n    @README.md\n")).toEqual([]);
  });

  test("shows an editor tag example in a fence as text, and lists no candidate", async () => {
    const { candidateMentionPaths, userMessageHtml } = await import("./user-message");
    const source = "```\n<ide_opened_file>src/app.ts</ide_opened_file>\n```";
    const container = parse(userMessageHtml(source, new Set(["src/app.ts"])).__html);

    expect(container.querySelector("code")?.textContent).toContain(
      "<ide_opened_file>src/app.ts</ide_opened_file>",
    );
    expect(candidateMentionPaths(source)).toEqual([]);
  });

  test("renders a review prompt's diff as one diff code block without mentions", () => {
    const body = [
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,4 +1,5 @@",
      " // Copyright (c) 2026 P <p@gmail.com>",
      " ",
      "-/** @param x",
      "+ * @returns y",
      "+  </diff>",
    ].join("\n");
    const source = `### Diff\n\n<diff>\n${body}\n</diff>\n\nRun \`git diff\``;
    const container = parse(userMessageHtml(source, new Set(["param"])).__html);

    expect(container.querySelectorAll("pre > code.language-diff")).toHaveLength(1);
    expect(container.querySelector("code.language-diff")?.textContent).toBe(`${body}\n`);
    expect(container.querySelector("ul, a")).toBeNull();
    expect(container.lastElementChild?.textContent).toBe("Run git diff");
    expect(candidateMentionPaths(source)).toEqual([]);
  });

  test("lists prose mentions and editor-tag files, without suffixes or duplicates", async () => {
    const { candidateMentionPaths } = await import("./user-message");
    const source =
      '<ide_opened_file>a.ts</ide_opened_file> @a.ts:L2 @"b c.ts"#3 `@code.ts`\n\n<ide_selection file="d.ts" range=L1-L2>\nx\n</ide_selection>';

    expect(candidateMentionPaths(source)).toEqual(["a.ts", "b c.ts", "d.ts"]);
  });
});

describe("command and issue highlights", () => {
  /**
   * Lists the text of every non-clickable highlight in a rendered message.
   *
   * @param html the rendered message HTML
   * @returns each highlight's text, in document order
   */
  function highlights(html: string): (string | null)[] {
    return Array.from(
      parse(html).querySelectorAll(".omp-mention:not([data-mention])"),
      (node) => node.textContent,
    );
  }

  test("highlights prose issue references only as whole words", async () => {
    const { userMessageHtml } = await import("./user-message");
    const source =
      "see owner/repo#12, x-owner/repo#3 and a.b/c-d#4\n\nnot `owner/repo#5`, owner/repo#6x or text/owner/repo#7";

    expect(highlights(userMessageHtml(source).__html)).toEqual([
      "owner/repo#12",
      "x-owner/repo#3",
      "a.b/c-d#4",
    ]);
  });

  test("highlights the given command once, as a whole prose word", async () => {
    const { userMessageHtml } = await import("./user-message");
    const source = "`/skill:review` then /skill:reviewer, /skill:review and /skill:review again";

    expect(highlights(userMessageHtml(source, undefined, "/skill:review").__html)).toEqual([
      "/skill:review",
    ]);
    expect(highlights(userMessageHtml(source).__html)).toEqual([]);
  });
});
