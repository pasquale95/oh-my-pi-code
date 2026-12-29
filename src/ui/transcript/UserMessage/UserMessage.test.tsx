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
  test("renders an ide_selection tag as an inline file plus code", async () => {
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
    expect(container.querySelector('[data-mention="sample.ts:L2-L2"]')?.textContent).toBe(
      "sample.ts:2",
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

  test("labels attachments by filename unless another file in the message shares it", async () => {
    // Same-named files in distinct roots collide on `.gitignore`.
    const opened: string[] = [];
    const { container } = render(
      <UserMessage
        store={store}
        message={userMessage(
          "@/work/client/.gitignore <ide_opened_file>/personal/client/.gitignore</ide_opened_file> <ide_opened_file>/work/client/src/config.ts</ide_opened_file>",
        )}
        onOpenFile={(path) => {
          opened.push(path);
        }}
      />,
    );
    await waitFor(() => expect(container.querySelectorAll(".omp-attach-card")).toHaveLength(2));

    // Collisions show the full path, in the text too; the unique filename stays short.
    expect(container.querySelector(".omp-mention")?.textContent).toBe("/work/client/.gitignore");
    const cards = [...container.querySelectorAll(".omp-attach-card")];
    expect(cards.map((card) => card.querySelector(".omp-attach-card-name")?.textContent)).toEqual([
      "/personal/client/.gitignore",
      "config.ts",
    ]);
    expect(cards[1]?.getAttribute("title")).toBe("/work/client/src/config.ts");

    // Labels do not change where a card navigates.
    fireEvent.click(cards[0]!);
    fireEvent.click(cards[1]!);
    expect(opened).toEqual(["/personal/client/.gitignore", "/work/client/src/config.ts"]);
  });

  test("renders plain prose unchanged", () => {
    const { container } = render(<UserMessage message={userMessage("just plain text")} />);

    expect(container.textContent).toContain("just plain text");
    expect(container.querySelector("[data-mention]")).toBeNull();
  });

  test("shows mentioned files only in the text, without a card", async () => {
    const { container } = render(
      <UserMessage
        store={store}
        message={userMessage("compare @docs/readme.md:L2-L5 with @docs/readme.md and @src/app.ts")}
      />,
    );
    await waitFor(() => expect(container.querySelectorAll(".omp-mention")).toHaveLength(3));

    const files = [...container.querySelectorAll(".omp-mention")];
    expect(files.map((file) => file.textContent)).toEqual(["readme.md:2-5", "readme.md", "app.ts"]);
    expect(files[2]?.querySelector("img.omp-file-icon, .codicon-file")).toBeTruthy();
    expect(container.querySelector(".omp-attach-card")).toBeNull();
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

  test("opens a quoted mention with spaces at its line, by click and by keyboard", async () => {
    // Render a message containing a quoted selection mention with spaces in the folder name.
    const opened: Array<{ path: string; line?: number }> = [];
    render(
      <UserMessage
        store={store}
        message={userMessage('check @"/Users/First Last/repo-b/src/app.ts:L4-L8" please')}
        onOpenFile={(path, line) => {
          opened.push({ path, line });
        }}
      />,
    );
    const file = await screen.findByRole("link", { name: "app.ts:4-8" });

    // Tab reaches the file, and Enter does what a click does.
    expect(file.tabIndex).toBe(0);
    fireEvent.click(file);
    fireEvent.keyDown(file, { key: "Enter" });
    const target = { path: "/Users/First Last/repo-b/src/app.ts", line: 4 };
    expect(opened).toEqual([target, target]);
  });

  test("shows only a command omp offers, and none in a subagent's transcript", () => {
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

    // The offered skill shows its name and icon, without opening anything.
    const highlight = container.querySelector(".omp-mention");
    expect(highlight?.textContent).toBe("caveman");
    expect(highlight?.querySelector(".codicon-zap")).not.toBeNull();
    expect(highlight?.hasAttribute("data-mention")).toBe(false);

    // An unknown command stays text.
    rerender(<UserMessage store={commandStore} message={userMessage("/skill:unknown be brief")} />);
    expect(container.querySelector(".omp-mention")).toBeNull();

    // Text sent to a subagent never ran as a command.
    rerender(<UserMessage store={commandStore} message={userMessage("/skill:caveman be brief")} />);
    expect(container.querySelector(".omp-mention")?.textContent).toBe("caveman");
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
