// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { formatMention, mentionFilePath, splitMentions } from "./highlight-mentions";

describe("splitMentions", () => {
  test("splits a lone mention from surrounding prose", () => {
    expect(splitMentions("look at @README.md please")).toEqual([
      { text: "look at ", isMention: false },
      { text: "@README.md", isMention: true, path: "README.md" },
      { text: " please", isMention: false },
    ]);
  });

  test("keeps a path with slashes and a #line suffix whole", () => {
    expect(splitMentions("see @src/ui/App.tsx#42")).toEqual([
      { text: "see ", isMention: false },
      { text: "@src/ui/App.tsx#42", isMention: true, path: "src/ui/App.tsx#42" },
    ]);
  });

  test("keeps a quoted path with spaces whole and exposes its decoded path", () => {
    // Quote a path with spaces, then split it back into its decoded path.
    const token = formatMention("/Users/First Last/repo-b/src/App.tsx");
    expect(token).toBe('@"/Users/First Last/repo-b/src/App.tsx"');
    expect(splitMentions(`see ${token} now`)).toEqual([
      { text: "see ", isMention: false },
      {
        text: '@"/Users/First Last/repo-b/src/App.tsx"',
        isMention: true,
        path: "/Users/First Last/repo-b/src/App.tsx",
      },
      { text: " now", isMention: false },
    ]);
  });

  test("treats a trailing bare @ as prose (no token after it)", () => {
    expect(splitMentions("hello @")).toEqual([{ text: "hello @", isMention: false }]);
    expect(splitMentions("hello @ world")).toEqual([{ text: "hello @ world", isMention: false }]);
  });

  test("treats an @ inside a word, such as an email address, as prose", () => {
    expect(splitMentions("email me at foo@bar.com")).toEqual([
      { text: "email me at foo@bar.com", isMention: false },
    ]);
    expect(splitMentions("foo@bar.com @a.ts")).toEqual([
      { text: "foo@bar.com ", isMention: false },
      { text: "@a.ts", isMention: true, path: "a.ts" },
    ]);
  });

  test("keeps a single-quoted path whole", () => {
    expect(splitMentions("see @'a b.ts'")).toEqual([
      { text: "see ", isMention: false },
      { text: "@'a b.ts'", isMention: true, path: "a b.ts" },
    ]);
  });

  test("an unquoted mention ends at a second @, which must itself follow a boundary", () => {
    expect(splitMentions("@a.ts@b.ts")).toEqual([
      { text: "@a.ts", isMention: true, path: "a.ts" },
      { text: "@b.ts", isMention: false },
    ]);
    expect(splitMentions("")).toEqual([]);
  });

  test("leaves trailing punctuation as prose so the path matches what the CLI attaches", () => {
    expect(splitMentions("see @a.ts.")).toEqual([
      { text: "see ", isMention: false },
      { text: "@a.ts", isMention: true, path: "a.ts" },
      { text: ".", isMention: false },
    ]);
    expect(splitMentions("@a.ts, and @b.ts!")).toEqual([
      { text: "@a.ts", isMention: true, path: "a.ts" },
      { text: ", and ", isMention: false },
      { text: "@b.ts", isMention: true, path: "b.ts" },
      { text: "!", isMention: false },
    ]);
  });

  test("accepts an @ after an opening bracket or quote, as the CLI does", () => {
    expect(splitMentions("(@src/a.ts)")).toEqual([
      { text: "(", isMention: false },
      { text: "@src/a.ts", isMention: true, path: "src/a.ts" },
      { text: ")", isMention: false },
    ]);
  });

  test("preserves multiple mentions across lines", () => {
    expect(splitMentions("@a.ts\nand @b/c.md")).toEqual([
      { text: "@a.ts", isMention: true, path: "a.ts" },
      { text: "\nand ", isMention: false },
      { text: "@b/c.md", isMention: true, path: "b/c.md" },
    ]);
  });
});

describe("formatMention", () => {
  test("quotes a path the CLI would otherwise cut short", () => {
    expect(formatMention("src/a.ts")).toBe("@src/a.ts");
    expect(formatMention("node_modules/@types/node/index.d.ts")).toBe(
      '@"node_modules/@types/node/index.d.ts"',
    );
    expect(formatMention("(draft)notes.md")).toBe('@"(draft)notes.md"');
    expect(formatMention("notes.")).toBe('@"notes."');
  });

  test("a quoted picked path splits back into the same path", () => {
    const token = formatMention("node_modules/@types/node/index.d.ts");
    expect(splitMentions(`see ${token}.`)[1]).toEqual({
      text: token,
      isMention: true,
      path: "node_modules/@types/node/index.d.ts",
    });
  });
});

describe("mentionFilePath", () => {
  test("strips line and range suffixes only", () => {
    expect(mentionFilePath("src/App.tsx#42")).toBe("src/App.tsx");
    expect(mentionFilePath("src/App.tsx:L2-L4")).toBe("src/App.tsx");
    expect(mentionFilePath("src/App.tsx")).toBe("src/App.tsx");
  });
});
