// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { installJsdom, removeJsdom } from "../../../../test/jsdom";

// DOMPurify.sanitize needs a real DOM (it walks and rewrites actual DOM
// nodes) — this file registers jsdom globals for its own lifetime only
// and unregisters them afterward, rather than relying on a global preload,
// so tier-1 files never accidentally see a DOM.
// jsdom is used instead of happy-dom because happy-dom keeps event attributes
// on nested elements and drops wrappers such as <table>, which hides the
// sanitizer behaviour these tests exist to check.
// The renderer is imported after registration because DOMPurify binds to the
// active window and the Mermaid module registers its custom element on load.
beforeAll(installJsdom);

afterAll(removeJsdom);

/**
 * Reads the color the generated stylesheet gives the token with the given text.
 *
 * @param container the rendered markdown
 * @param text the exact text of one token
 * @returns the lower-case CSS color, or undefined when the token is uncolored
 */
function colorOf(container: Element, text: string): string | undefined {
  const token = Array.from(container.querySelectorAll("span")).find(
    (span) => span.textContent === text,
  );
  const sheet = Array.from(document.head.querySelectorAll("style"), (style) => style.textContent);
  const rule = new RegExp(`\\.${token?.className}\\{color:([^;}]+)`, "i").exec(sheet.join(""));

  return rule?.[1]?.toLowerCase();
}

describe("renderMarkdown", () => {
  test("renders basic markdown to HTML", async () => {
    const { renderMarkdown } = await import("./markdown");
    expect(renderMarkdown("**bold** and _italic_")).toContain("<strong>bold</strong>");
  });

  test("escapes Mermaid source into its diagram fallback instead of running it", async () => {
    const { renderMarkdown } = await import("./markdown");
    const source = 'flowchart LR\nA["<script>alert(1)</script>"] --> B[Done]';
    const container = document.createElement("div");
    container.innerHTML = renderMarkdown(`\`\`\`mermaid\n${source}\n\`\`\``);

    // The diagram wrapper survives sanitization around the escaped fallback,
    // with no executable markup and no premature image.
    expect(container.querySelector("omp-mermaid code.language-mermaid")?.textContent).toContain(
      source,
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });

  test("colors fenced code with theme-following fallback colors before the host sends a theme", async () => {
    // Render shell code before any editor theme arrived.
    const { renderMarkdown } = await import("./markdown");
    const container = document.createElement("div");
    container.innerHTML = renderMarkdown('```bash\necho "$HOME" # greeting\n```');

    // Commands and variables take the workbench-derived colors through classes, not inline styles.
    expect(container.querySelector("code")?.className).toBe("language-bash");
    expect(colorOf(container, "echo")).toBe("var(--omp-syntax-function)");
    expect(colorOf(container, "$HOME")).toBe("var(--omp-syntax-variable)");
    expect(container.querySelector("[style]")).toBeNull();
  });

  test("highlights every fence label that earlier replies used", async () => {
    // Labels highlight.js accepted; plain-text labels were never colored and stay plain.
    const { renderMarkdown } = await import("./markdown");
    const labels =
      "atom bash c cc console cpp cs csharp css cxx diff gemspec go golang graphql gyp h h++ hh hpp html hxx ini ipython irb java js json json5 jsonc jsp jsx kotlin kt ktm ktx less lua mak make makefile md markdown mk mkd mkdown mm obj-c obj-c++ objective-c++ objectivec patch perl php php-template pl plist pluto pm podspec py pycon python python-repl r rb rss ruby rs rust scss sh shell shellsession sql svg swift thor toml ts tsx typescript vb vbnet wasm wsf xhtml xjb xml xsd xsl yaml yml zsh".split(
        " ",
      );

    const plain = labels.filter(
      (label) => !renderMarkdown(`\`\`\`${label}\nx\n\`\`\``).includes("omp-tk-"),
    );
    expect(plain).toEqual([]);
  });

  test("keeps highlighted code text exact and inert", async () => {
    // Markup inside a highlighted language is code, not page content.
    const { renderMarkdown } = await import("./markdown");
    const source = '<script>alert(1)</script>\n<img src=x onerror="alert(1)"> & done';
    const container = document.createElement("div");
    container.innerHTML = renderMarkdown(`\`\`\`html\n${source}\n\`\`\``);

    expect(container.querySelector("code")?.textContent).toBe(`${source}\n`);
    expect(container.querySelector("script, img")).toBeNull();
  });

  test("switches code colors to the editor theme and back to the fallback colors", async () => {
    const { renderMarkdown } = await import("./markdown");
    const { setSyntaxTheme } = await import("./highlight");
    const render = () => {
      const container = document.createElement("div");
      container.innerHTML = renderMarkdown("```python\ndef hello():\n    pass\n```");

      return container;
    };

    // The editor's rules color the tokens they select, with the editor text color elsewhere.
    setSyntaxTheme({
      type: "dark",
      foreground: "#123456",
      tokenColors: [{ scope: "storage.type.function", settings: { foreground: "#ff0000" } }],
    });
    expect(colorOf(render(), "def")).toBe("#ff0000");
    expect(colorOf(render(), " hello():")).toBe("#123456");

    // A theme without readable rules falls back to the theme-following colors.
    setSyntaxTheme({ type: "light" });
    expect(colorOf(render(), "def")).toBe("var(--omp-syntax-keyword)");

    // A malformed rule costs only the theme's exact colors, never the rendering.
    setSyntaxTheme({
      type: "dark",
      tokenColors: [{ scope: [42 as never], settings: { foreground: 42 as never } }],
    });
    expect(colorOf(render(), "def")).toBe("var(--omp-syntax-keyword)");
    setSyntaxTheme({ type: "dark" });
  });

  test("keeps unknown fenced languages escaped and unhighlighted", async () => {
    const { renderMarkdown } = await import("./markdown");
    const html = renderMarkdown("```unknown-language\n<script>alert(1)</script>\n```");

    expect(html).toContain('class="language-unknown-language"');
    expect(html).not.toContain("omp-tk-");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
  });

  test("strips a top-level script tag", async () => {
    const { renderMarkdown } = await import("./markdown");
    const html = renderMarkdown("<script>window.x = 1</script>");
    expect(html).not.toContain("<script>");
  });

  test("shows tag-like text in a user message exactly as typed", async () => {
    // `path` is an SVG-only tag, so the sanitizer removes it together with everything after it.
    const { userMessageHtml } = await import("../helpers/user-message");
    const container = document.createElement("div");
    container.innerHTML = userMessageHtml(
      "specify <path>:<path>, but just <path>, easier. keep <foo>bar</foo> baz\nSENTINEL_END",
    ).__html;
    expect(container.textContent?.trim()).toBe(
      "specify <path>:<path>, but just <path>, easier. keep <foo>bar</foo> bazSENTINEL_END",
    );
    expect(container.querySelector("foo, path")).toBeNull();
  });

  test("keeps the line breaks and indentation of raw HTML in a user message", async () => {
    // The newline sits inside one HTML token, so only whitespace preservation keeps it visible.
    const { userMessageHtml } = await import("../helpers/user-message");
    const container = document.createElement("div");
    container.innerHTML = userMessageHtml(
      'Use <span\n  title="x"> here\n\n<div>\n  block\n</div>\n\nSENTINEL_END',
    ).__html;
    const raw = Array.from(container.querySelectorAll(".omp-raw-html"), (node) => node.textContent);
    expect(raw).toEqual(['<span\n  title="x">', "<div>\n  block\n</div>"]);
    expect(container.querySelectorAll("p")).toHaveLength(3);
    expect(container.textContent).toContain("SENTINEL_END");
  });

  test("shows placeholder tags in a reply as text and keeps the text after them", async () => {
    // `path` would take the rest of the reply with it; `T` would vanish on its own.
    const { renderMarkdown } = await import("./markdown");
    const container = document.createElement("div");
    container.innerHTML = renderMarkdown(
      "Set <path>:<path>, use Array<T> or <my-tag>, then <details><summary>More</summary>hidden</details> SENTINEL_END",
    );
    expect(container.textContent?.trim()).toBe(
      "Set <path>:<path>, use Array<T> or <my-tag>, then Morehidden SENTINEL_END",
    );
    expect(container.querySelector("details summary")?.textContent).toBe("More");
    expect(container.querySelector("path, t, my-tag")).toBeNull();
  });

  test("never creates a renderer element from a reply's raw tag", async () => {
    // Agent-written `omp-code` stays text, so the registered element's constructor never runs for it.
    const { renderMarkdown } = await import("./markdown");
    const container = document.createElement("div");
    container.innerHTML = renderMarkdown(
      "before <omp-code>x</omp-code> after <script>x()</script>",
    );
    expect(container.querySelector("omp-code, script")).toBeNull();
    expect(container.textContent?.trim()).toBe("before <omp-code>x</omp-code> after");
  });

  test("keeps a known tag whose attribute or neighboring comment holds a placeholder", async () => {
    // A `<T>` in a quoted value or a comment is text, so the `kbd` around it still renders.
    const { renderMarkdown } = await import("./markdown");
    const container = document.createElement("div");
    container.innerHTML = renderMarkdown('Use <kbd title="press <T>">Ctrl</kbd> <!-- <T> --> now');
    expect(container.querySelector("kbd")?.getAttribute("title")).toBe("press <T>");
    expect(container.textContent?.trim()).toBe("Use Ctrl  now");
  });

  test("strips event handlers and script links from markup nested in a paragraph", async () => {
    // Inline HTML is wrapped in a paragraph, which is where every real reply puts it.
    const { renderMarkdown } = await import("./markdown");
    const container = document.createElement("div");
    container.innerHTML = renderMarkdown(
      'see <img src="data:image/png;base64,aGk=" onerror="alert(1)"> and <a href="#" onclick="alert(1)">here</a> or [there](javascript:alert(1))',
    );

    // The safe parts stay; no element keeps a handler or a script URL.
    expect(container.querySelector("p img")?.getAttribute("src")).toBe(
      "data:image/png;base64,aGk=",
    );
    expect(container.querySelector("p a")?.textContent).toBe("here");
    const attributes = Array.from(container.querySelectorAll("*"), (node) =>
      Array.from(node.attributes),
    ).flat();
    expect(attributes.filter((attribute) => attribute.name.startsWith("on"))).toEqual([]);
    expect(attributes.filter((attribute) => attribute.value.includes("javascript:"))).toEqual([]);
  });

  test("renders a markdown image from the web as a link instead of loading it", async () => {
    const { renderMarkdown } = await import("./markdown");
    const container = document.createElement("div");
    container.innerHTML = renderMarkdown("![Diagram](https://example.com/pixel.png?d=value)");

    // No element may point the page at the remote source.
    expect(container.querySelector("img")).toBeNull();
    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe("https://example.com/pixel.png?d=value");
    expect(link?.textContent).toBe("Diagram");
  });

  test("turns a raw HTML image in a reply into a link", async () => {
    const { renderMarkdown } = await import("./markdown");
    const container = document.createElement("div");
    container.innerHTML = renderMarkdown('<img src="https://example.com/raw.png" alt="Raw">');

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("a")?.getAttribute("href")).toBe("https://example.com/raw.png");
  });

  test("keeps an embedded image and drops a source-less one", async () => {
    const { renderMarkdown } = await import("./markdown");
    const embedded = document.createElement("div");
    embedded.innerHTML = renderMarkdown("![Pixel](data:image/png;base64,aGk=)");
    expect(embedded.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,aGk=");

    // Without a source there is nothing to display and nothing to link to.
    const bare = document.createElement("div");
    bare.innerHTML = renderMarkdown('<img alt="bare">');
    expect(bare.querySelector("img")).toBeNull();
  });

  test("strips inline styles that could fetch a remote image", async () => {
    const { renderMarkdown } = await import("./markdown");
    const html = renderMarkdown(
      '<div style="background-image:url(https://example.com/c.png)">x</div>',
    );

    expect(html).not.toContain("style=");
    expect(html).not.toContain("background-image");
  });

  test("keeps a linked image's destination on the outer link", async () => {
    const { renderMarkdown } = await import("./markdown");
    // A badge links to its build page; the visible label must not repoint there.
    const container = document.createElement("div");
    container.innerHTML = renderMarkdown(
      "[![Build status](https://example.com/badge.svg)](https://example.com/build)",
    );

    const anchors = Array.from(container.querySelectorAll("a"));
    expect(anchors).toHaveLength(1);
    expect(anchors[0]?.getAttribute("href")).toBe("https://example.com/build");
    expect(anchors[0]?.textContent).toBe("Build status");
    expect(container.querySelector("img")).toBeNull();
  });

  test("rewrites images in markup the transcript did not render", async () => {
    const { linkExternalImages } = await import("./markdown");
    // omp's tool-card renderer builds its own markdown; its remote image must
    // become a link too, while an embedded thumbnail stays an image.
    const container = document.createElement("div");
    container.innerHTML =
      '<div class="tr-md"><img src="https://example.com/chart.png" alt="chart"></div>' +
      '<div class="tv-imgs"><img class="tv-img" src="data:image/png;base64,aGk=" alt="thumb"></div>';
    linkExternalImages(container);

    const remote = container.querySelector(".tr-md");
    expect(remote?.querySelector("img")).toBeNull();
    expect(remote?.querySelector("a")?.getAttribute("href")).toBe("https://example.com/chart.png");
    expect(container.querySelector(".tv-img")).not.toBeNull();
  });

  test("preserves a plain markdown link's href", async () => {
    const { renderMarkdown } = await import("./markdown");
    const html = renderMarkdown("[docs](https://example.com)");
    expect(html).toContain('href="https://example.com"');
  });

  test("renders a GFM table", async () => {
    const { renderMarkdown } = await import("./markdown");
    const container = document.createElement("div");
    container.innerHTML = renderMarkdown("| a | b |\n| - | - |\n| 1 | 2 |");
    expect(container.querySelector("table thead th")?.textContent).toBe("a");
    expect(container.querySelector("table tbody td")?.textContent).toBe("1");
  });

  test("gives every fenced block exactly one copy button", async () => {
    const { renderMarkdown } = await import("./markdown");
    const container = document.createElement("div");
    document.body.append(container);
    try {
      // One highlightable and one unknown-language fence, rendered into a connected container.
      container.innerHTML = renderMarkdown("```bash\necho hi\n```\n\n```nonsense\nplain\n```");

      const blocks = Array.from(container.querySelectorAll("omp-code"));
      expect(blocks).toHaveLength(2);
      for (const block of blocks) {
        expect(block.querySelectorAll('button[aria-label="Copy code"]')).toHaveLength(1);
      }

      // Re-inserting a block reconnects it without adding a second button.
      const block = blocks[0]!;
      block.remove();
      container.append(block);
      expect(block.querySelectorAll("button")).toHaveLength(1);
    } finally {
      container.remove();
    }
  });

  test("copies exactly the source of each code block when its button is clicked", async () => {
    const { renderMarkdown } = await import("./markdown");
    const container = document.createElement("div");
    document.body.append(container);
    const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: (text: string) => copied.push(text) },
    });
    try {
      // A fence ending in a blank line, an unknown-language fence, and a raw HTML block.
      container.innerHTML = renderMarkdown(
        "```bash\necho hi\n\n```\n\n```nonsense\nplain\n```\n\n<pre><code>echo hi</code></pre>",
      );

      // Click each block's single Copy code button.
      const blocks = Array.from(container.querySelectorAll("omp-code"));
      for (const block of blocks) {
        const buttons = block.querySelectorAll<HTMLButtonElement>('button[aria-label="Copy code"]');
        expect(buttons).toHaveLength(1);
        buttons[0]!.click();
      }

      // Each copy equals the block's source, with no added newline.
      expect(copied).toEqual(["echo hi\n", "plain", "echo hi"]);
    } finally {
      container.remove();
      if (previous) {
        Object.defineProperty(navigator, "clipboard", previous);
      } else {
        Reflect.deleteProperty(navigator, "clipboard");
      }
    }
  });

  test("keeps leading newlines when copying a raw pre without a code child", async () => {
    const { renderMarkdown } = await import("./markdown");
    const container = document.createElement("div");
    document.body.append(container);
    const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: (text: string) => copied.push(text) },
    });
    try {
      // Raw HTML whose text starts with blank lines; the sanitizer's own parse drops one.
      container.innerHTML = renderMarkdown("<pre>\n\n\nfoo</pre>");

      // Click the block's Copy code button.
      container.querySelector<HTMLButtonElement>('button[aria-label="Copy code"]')?.click();

      // The template pass must not drop a second newline.
      expect(copied).toEqual(["\nfoo"]);
    } finally {
      container.remove();
      if (previous) {
        Object.defineProperty(navigator, "clipboard", previous);
      } else {
        Reflect.deleteProperty(navigator, "clipboard");
      }
    }
  });

  describe("math", () => {
    /**
     * Renders markdown into a detached container.
     *
     * @param source the markdown to render
     * @returns the container holding the rendered HTML
     */
    async function renderInto(source: string): Promise<HTMLElement> {
      const { renderMarkdown } = await import("./markdown");
      const container = document.createElement("div");
      container.innerHTML = renderMarkdown(source);

      return container;
    }

    test("typesets inline math as MathML and keeps the prose around it", async () => {
      // Render inline math from both inline delimiters.
      const container = await renderInto("The area is $x^2$ today and \\(y\\) too.");

      // Both formulas are MathML and the prose keeps no delimiter.
      expect(container.querySelectorAll("omp-math math")).toHaveLength(2);
      expect(container.querySelector("math msup")).not.toBeNull();
      expect(container.textContent).toContain("The area is");
      expect(container.textContent).not.toContain("$");
    });

    test("typesets display math from both delimiters as a block", async () => {
      // Render one display formula per delimiter.
      const container = await renderInto("Intro\n\n$$\\int_0^1 f$$\n\n\\[\nE = mc^2\n\\]");

      // Each is a display block.
      const blocks = container.querySelectorAll("omp-math.omp-math-display math");
      expect(blocks).toHaveLength(2);
      expect(blocks[0]?.getAttribute("display")).toBe("block");
    });

    test("leaves currency and code spans as typed", async () => {
      // Render prices, math-like code and a code span between delimiters.
      const currency = await renderInto("It costs $5 and then $10.");
      const code = await renderInto("Use `$x^2$` and\n\n```\n$$a$$\n```");
      const guarded = await renderInto("Run $x `ls` y$ now.");

      // None of them becomes math, and the code span stays code.
      expect(currency.querySelector("math")).toBeNull();
      expect(currency.textContent).toContain("$5 and then $10");
      expect(code.querySelector("math")).toBeNull();
      expect(code.textContent).toContain("$x^2$");
      expect(guarded.querySelector("math")).toBeNull();
      expect(guarded.querySelector("code")?.textContent).toBe("ls");
    });

    test("shows the source of invalid math instead of an error box", async () => {
      // Render a formula KaTeX cannot parse.
      const container = await renderInto("Broken $\\frac{a$ math");

      // Its source shows without KaTeX's styled error span.
      expect(container.querySelector(".katex-error")).toBeNull();
      expect(container.querySelector("[style]")).toBeNull();
      expect(container.textContent).toContain("\\frac{a");
    });

    test("never turns math into a link or a styled element", async () => {
      // Render every KaTeX command that could link, style or load.
      const container = await renderInto(
        "$\\href{javascript:alert(1)}{x}$ $\\url{https://example.com}$ $\\htmlClass{evil}{y}$ $\\htmlStyle{color:red}{z}$ $\\includegraphics{https://example.com/a.png}$",
      );

      // None of them reaches the page as a link, image, class or style.
      expect(container.querySelector("a, img, [href], [src], [style], [class*=evil]")).toBeNull();
    });

    test("strips links and styles from MathML before it reaches the page", async () => {
      // Sanitize MathML that carries every attribute the policy must refuse.
      const { sanitizeMathml } = await import("./math");
      const container = document.createElement("div");
      container.innerHTML = sanitizeMathml(
        '<math href="https://example.com" xlink:href="https://example.com"><mi class="x" style="color:red">x</mi></math>',
      );

      // The formula survives without them.
      expect(container.querySelector("math mi")?.textContent).toBe("x");
      expect(container.querySelector("[href], [xlink\\:href], [class], [style]")).toBeNull();
    });

    test("still strips MathML and math placeholders written by the agent", async () => {
      // Render raw MathML and a raw placeholder in the markdown itself.
      const container = await renderInto(
        '<math><mi>x</mi></math>\n\n<omp-math>x^2</omp-math>\n\n<p>a <math href="javascript:alert(1)"><mtext>b</mtext></math></p>',
      );

      // Neither becomes live markup.
      expect(container.querySelector("math, omp-math, [href]")).toBeNull();
    });

    test("typesets math in a user message and keeps its line breaks and typed tags", async () => {
      // Render a user message, which adds line breaks and its own raw HTML handling.
      const { userMessageHtml } = await import("../helpers/user-message");
      const container = document.createElement("div");
      container.innerHTML = userMessageHtml("solve $x^2$\nfor <T>").__html;

      // Math, the typed newline and the placeholder tag all survive.
      expect(container.querySelector("omp-math math msup")).not.toBeNull();
      expect(container.querySelector("br")).not.toBeNull();
      expect(container.textContent).toContain("<T>");
    });
  });
});
