// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { readySnapshot } from "../../../../test/fixtures/host-state";
import type { WireMessage } from "../../../protocol/omp";
import { HostStore } from "../../state/store";
import { UserMessage } from "./UserMessage";

/** Confirms fixture files without depending on the machine's workspace.
 * @param paths references supplied by the rendered message
 * @returns the fixture references
 */
async function confirmFiles(paths: readonly string[]): Promise<readonly string[]> {
  return paths;
}

const store = new HostStore();
store.validateMentionPaths = confirmFiles;

function userMessage(content: string): Extract<WireMessage, { role: "user" }> {
  return { role: "user", content, timestamp: 0 } as Extract<WireMessage, { role: "user" }>;
}

describe("UserMessage", () => {
  test("renders an ide_selection tag as an inline chip plus code", async () => {
    const { container } = render(
      <UserMessage
        store={store}
        message={userMessage(
          'what is this? @README.md\n\n<ide_selection file="sample.ts" range=L2-L2>\nconsole.log(greeting);\n</ide_selection>',
        )}
      />,
    );

    await waitFor(() =>
      expect(container.querySelector('[data-mention="README.md"]')).not.toBeNull(),
    );
    // Mentions keep their open-file hook; the raw tag is neither an element nor text.
    expect(container.querySelector('[data-mention="sample.ts#2"]')?.textContent).toBe(
      "@sample.ts:L2-L2",
    );
    expect(container.querySelector('[data-mention="README.md"]')).not.toBeNull();
    expect(container.textContent).toContain("console.log(greeting);");
    expect(container.getElementsByTagName("ide_selection")).toHaveLength(0);
    expect(container.textContent).not.toContain("ide_selection");
  });

  test("renders an ide_opened_file tag only as an attached-file card", async () => {
    const { container } = render(
      <UserMessage
        store={store}
        message={userMessage("explain <ide_opened_file>src/app.ts</ide_opened_file> please")}
      />,
    );
    await waitFor(() => expect(container.querySelector(".omp-attach-card")).not.toBeNull());

    // The tag becomes a card, never an element or visible text.
    expect(container.getElementsByTagName("ide_opened_file")).toHaveLength(0);
    expect(container.textContent).not.toContain("ide_opened_file");
    expect(container.textContent).toContain("please");
    const cards = container.querySelectorAll(".omp-attach-card");
    expect(cards.length).toBe(1);
    expect(cards[0]?.getAttribute("title")).toBe("src/app.ts");
    expect(cards[0]?.textContent).toContain("app.ts");
  });

  test("shows the attachment card and no tag text after an HTML tag that never closes", async () => {
    const carrier = "<ide_opened_file>src/app.ts</ide_opened_file>";

    for (const prompt of [`<hr>\n\n${carrier}`, `<hr>\n${carrier}`, `<div>\ntext\n\n${carrier}`]) {
      const { container, unmount } = render(
        <UserMessage store={store} message={userMessage(prompt)} />,
      );
      await waitFor(() => expect(container.querySelectorAll(".omp-attach-card")).toHaveLength(1));

      expect(container.textContent).not.toContain("ide_opened_file");
      unmount();
    }
  });

  test("labels attachments by filename unless another card in the message shares it", async () => {
    // Same-named and distinct roots collide on `.gitignore`; the repeated config is one file.
    const opened: string[] = [];
    const { container } = render(
      <UserMessage
        store={store}
        message={userMessage(
          "@/work/client/.gitignore @/personal/client/.gitignore @/repo-b/.gitignore @/work/client/src/config.ts:L2-L4 <ide_opened_file>/work/client/src/config.ts</ide_opened_file>",
        )}
        onOpenFile={(path) => {
          opened.push(path);
        }}
      />,
    );
    await waitFor(() => expect(container.querySelectorAll(".omp-attach-card")).toHaveLength(4));

    // Collisions show the referenced path; the unique filename stays short.
    const cards = [...container.querySelectorAll(".omp-attach-card")];
    expect(cards.map((card) => card.querySelector(".omp-attach-card-name")?.textContent)).toEqual([
      "/work/client/.gitignore",
      "/personal/client/.gitignore",
      "/repo-b/.gitignore",
      "config.ts",
    ]);
    expect(cards[3]?.getAttribute("title")).toBe("/work/client/src/config.ts");

    // Labels do not change where a card navigates.
    fireEvent.click(cards[1]!);
    fireEvent.click(cards[3]!);
    expect(opened).toEqual(["/personal/client/.gitignore", "/work/client/src/config.ts"]);
  });

  test("renders plain prose unchanged", () => {
    const { container } = render(<UserMessage message={userMessage("just plain text")} />);

    expect(container.textContent).toContain("just plain text");
    expect(container.querySelector("[data-mention]")).toBeNull();
  });

  test("renders one attached-file card per referenced file", async () => {
    const { container } = render(
      <UserMessage
        store={store}
        message={userMessage("compare @docs/readme.md:L2-L5 with @docs/readme.md and @src/app.ts")}
      />,
    );
    await waitFor(() => expect(container.querySelectorAll(".omp-attach-card")).toHaveLength(2));

    const cards = container.querySelectorAll(".omp-message-body .omp-attach-card");
    expect(cards.length).toBe(2);
    expect(cards[0]?.getAttribute("title")).toBe("docs/readme.md");
    expect(cards[0]?.textContent).toContain("readme.md");
    expect(cards[1]?.getAttribute("title")).toBe("src/app.ts");
    expect(cards[1]?.querySelector("img.omp-file-icon, .codicon-file")).toBeTruthy();
  });

  test("omits the attached-files row when no files are referenced", () => {
    const { container } = render(<UserMessage message={userMessage("hello")} />);

    expect(container.querySelector(".omp-context-chips")).toBeNull();
  });

  test("opens attached files on click", async () => {
    const opened: string[] = [];
    const { container } = render(
      <UserMessage
        store={store}
        message={userMessage("fix <ide_opened_file>src/app.ts</ide_opened_file>")}
        onOpenFile={(path) => {
          opened.push(path);
        }}
      />,
    );
    await waitFor(() => expect(container.querySelector(".omp-attach-card")).not.toBeNull());

    const card = container.querySelector(".omp-attach-card");
    if (!card) {
      throw new Error("no card rendered");
    }
    fireEvent.click(card);
    expect(opened).toEqual(["src/app.ts"]);
  });

  test("parses quoted mentions with spaces for attachment cards and click navigation", async () => {
    // Render a message containing a quoted selection mention with spaces in the folder name.
    const opened: Array<{ path: string; line?: number }> = [];
    const { container } = render(
      <UserMessage
        store={store}
        message={userMessage('check @"/Users/First Last/repo-b/src/app.ts:L4-L8" please')}
        onOpenFile={(path, line) => {
          opened.push({ path, line });
        }}
      />,
    );
    await waitFor(() => expect(container.querySelector(".omp-attach-card")).not.toBeNull());

    // Both the attachment card and the inline mention chip resolve the full unquoted path.
    const card = container.querySelector(".omp-attach-card");
    const chip = container.querySelector(".omp-mention");
    expect(card?.getAttribute("title")).toBe("/Users/First Last/repo-b/src/app.ts");
    expect(card?.querySelector(".omp-attach-card-name")?.textContent).toBe("app.ts");
    fireEvent.click(card!);
    fireEvent.click(chip!);
    expect(opened).toEqual([
      { path: "/Users/First Last/repo-b/src/app.ts", line: undefined },
      { path: "/Users/First Last/repo-b/src/app.ts", line: 4 },
    ]);
  });

  test("highlights only a command omp offers, and none in a subagent's transcript", () => {
    // A main-session store that offers one skill.
    const commandStore = new HostStore();
    commandStore.validateMentionPaths = confirmFiles;
    const offered = readySnapshot({
      availableCommands: [{ name: "skill:caveman", source: "skill" }],
    });
    commandStore.handleMessage({ kind: "snapshot", state: offered });
    const { container, rerender } = render(
      <UserMessage store={commandStore} message={userMessage("/skill:caveman be brief")} />,
    );

    // The offered skill is highlighted, without becoming a clickable file chip.
    const highlight = container.querySelector(".omp-mention");
    expect(highlight?.textContent).toBe("/skill:caveman");
    expect(highlight?.hasAttribute("data-mention")).toBe(false);

    // An unknown command stays text.
    rerender(<UserMessage store={commandStore} message={userMessage("/skill:unknown be brief")} />);
    expect(container.querySelector(".omp-mention")).toBeNull();

    // Text sent to a subagent never ran as a command.
    rerender(<UserMessage store={commandStore} message={userMessage("/skill:caveman be brief")} />);
    expect(container.querySelector(".omp-mention")?.textContent).toBe("/skill:caveman");
    act(() =>
      commandStore.handleMessage({
        kind: "snapshot",
        state: {
          ...offered,
          subagentView: { path: ["a"], available: true, entries: [], activeTools: [], senders: {} },
        },
      }),
    );
    expect(container.querySelector(".omp-mention")).toBeNull();
  });

  test("the branch action calls onBranch without a dialog and exists only when the message is branchable", () => {
    // Render a persisted message with branching available.
    const branched: string[] = [];
    const { container, rerender } = render(
      <UserMessage
        message={userMessage("continue from here")}
        onBranch={() => branched.push("branch")}
      />,
    );

    // The control is a real button, so focus and activation work without a mouse.
    const action = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Branch from this message"]',
    );
    expect(action?.disabled).toBe(false);

    // Activating it calls the handler directly, with no confirmation dialog.
    fireEvent.click(action!);
    expect(branched).toEqual(["branch"]);
    expect(screen.queryByRole("dialog")).toBeNull();

    // Without an onBranch handler the row keeps only its copy control.
    rerender(<UserMessage message={userMessage("continue from here")} />);
    expect(container.querySelector('button[aria-label="Branch from this message"]')).toBeNull();
  });

  test("keeps the branch action visible when branching is temporarily unavailable", () => {
    // Render during a running turn, where the host refuses the operation.
    const { container } = render(
      <UserMessage message={userMessage("hello")} onBranch={() => {}} branchDisabled />,
    );

    const action = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Branch from this message"]',
    );
    expect(action?.disabled).toBe(true);
  });
});
