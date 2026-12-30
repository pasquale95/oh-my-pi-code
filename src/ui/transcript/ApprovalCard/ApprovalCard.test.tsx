// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "bun:test";
import type { PendingApproval } from "../../../protocol/host-state";
import {
  DEFAULT_TRANSCRIPT_PREFERENCES,
  TranscriptPreferencesContext,
} from "../helpers/transcript-preferences";
import { ApprovalCard } from "./ApprovalCard";

/**
 * Replaces `scrollHeight` with a mutable value, so the test DOM can simulate
 * a command wrapping across several rows.
 *
 * @param initial the scroll height the element reports at first
 * @returns a setter for the reported height and a restore function
 */
function mockScrollHeight(initial: number): { set: (value: number) => void; restore: () => void } {
  let value = initial;
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
    configurable: true,
    get: () => value,
  });
  return {
    set: (next: number) => {
      value = next;
    },
    restore: () => {
      if (original) {
        Object.defineProperty(HTMLElement.prototype, "scrollHeight", original);
      } else {
        delete (HTMLElement.prototype as unknown as Record<string, unknown>)["scrollHeight"];
      }
    },
  };
}

const approval: PendingApproval = {
  requestId: "req-1",
  title: "Allow tool: bash",
  options: ["Approve", "Deny"],
};

test("renders the title and details without interpreting them as markup", () => {
  // Supply an approval with additional details.
  render(
    <ApprovalCard
      approval={{
        ...approval,
        title: "Allow tool: bash\nReason: writes outside the workspace\nrm -rf /tmp/x",
      }}
      onAnswer={() => {}}
      onCancel={() => {}}
      onOpenFile={() => {}}
    />,
  );

  // The heading and detail lines remain visible.
  expect(screen.getByRole("alertdialog", { name: "Allow tool: bash" })).toBeTruthy();
  expect(screen.getByText("Reason: writes outside the workspace")).toBeTruthy();
  expect(screen.getByText("rm -rf /tmp/x")).toBeTruthy();
});

test("renders detail rows in their original order", () => {
  const { container } = render(
    <ApprovalCard
      approval={{
        ...approval,
        title: "Allow tool: read\nPath: src/file\nFolder: src\n  - file",
      }}
      onAnswer={() => {}}
      onCancel={() => {}}
      onOpenFile={() => {}}
    />,
  );

  const rows = Array.from(container.querySelectorAll(".omp-approval-detail > div"));
  expect(rows.map((row) => row.textContent)).toEqual(["Path: src/file", "Folder: src", "  - file"]);
  expect(rows[0]?.querySelector("span")?.textContent).toBe("Path:");
  expect(rows[0]?.querySelector("code")?.textContent).toBe("src/file");
  expect(rows[1]?.querySelector("span, code")).toBeNull();
  expect(rows[2]?.querySelector("span, code")).toBeNull();
});

test("keeps multiline bash commands together as literal text", () => {
  // The command includes text that must not become markup or a detail.
  const command = "printf '<script>literal</script>'\nReason: this is command text";
  const { container } = render(
    <ApprovalCard
      approval={{
        ...approval,
        title: `Allow tool: bash\nReason: explicit policy\nCommand: ${command}`,
      }}
      onAnswer={() => {}}
      onCancel={() => {}}
      onOpenFile={() => {}}
    />,
  );

  // The complete command is displayed literally and separate from policy details.
  expect(container.querySelector("pre code")?.textContent).toBe(command);
  expect(screen.getByText("Reason: explicit policy")).toBeTruthy();
  expect(container.querySelector("script")).toBeNull();
});

test("the close button and Escape dismiss the approval once, without picking an option", () => {
  // A permission prompt that offers only a grant still has a way out.
  for (const dismiss of [
    () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })),
    () => fireEvent.keyDown(screen.getByRole("button", { name: "Allow" }), { key: "Escape" }),
  ]) {
    const answers: string[] = [];
    let cancels = 0;
    const { unmount } = render(
      <ApprovalCard
        approval={{ requestId: "req-2", title: "Allow plugin", options: ["Allow"] }}
        onAnswer={(value) => answers.push(value)}
        onCancel={() => cancels++}
        onOpenFile={() => {}}
      />,
    );

    dismiss();
    dismiss();

    // One dismissal is sent, no option is picked, and every button locks.
    expect(cancels).toBe(1);
    expect(answers).toEqual([]);
    expect((screen.getByRole("button", { name: "Allow" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    unmount();
  }
});

test("a plan approval opens its plan file without answering; other approvals have no such button", () => {
  // Arrange: a plan approval that records what it opens and answers.
  const opened: string[] = [];
  const answers: string[] = [];
  let cancels = 0;
  const { rerender } = render(
    <ApprovalCard
      approval={{
        requestId: "plan-1",
        title: 'Approve plan "Refactor" and start implementation?\n\n# Refactor',
        options: ["Approve and execute", "Refine plan"],
        planFilePath: "/home/me/.omp/session/PLAN.md",
      }}
      onAnswer={(value) => answers.push(value)}
      onCancel={() => cancels++}
      onOpenFile={(path) => opened.push(path)}
    />,
  );

  // Act: open the plan.
  fireEvent.click(screen.getByRole("button", { name: "Open plan" }));

  // Assert: the plan opens, no answer is sent, and approving is still the highlighted choice.
  expect(opened).toEqual(["/home/me/.omp/session/PLAN.md"]);
  expect(answers).toEqual([]);
  expect(cancels).toBe(0);
  const approve = screen.getByRole("button", { name: "Approve and execute" }) as HTMLButtonElement;
  expect(approve.disabled).toBe(false);
  expect(approve.className).toBe("omp-primary-button");

  // A tool approval carries no plan.
  rerender(
    <ApprovalCard
      approval={approval}
      onAnswer={() => {}}
      onCancel={() => {}}
      onOpenFile={(path) => opened.push(path)}
    />,
  );
  expect(screen.queryByRole("button", { name: "Open plan" })).toBeNull();
});

test("wrapped commands expand without answering or reordering custom choices", () => {
  // The test DOM has no layout. Simulate a single line wrapping across five rows.
  const height = mockScrollHeight(120);
  const style = document.createElement("style");
  style.textContent = ".omp-approval-command { line-height: 20px }";
  document.head.append(style);
  try {
    const answers: string[] = [];
    const options = ["Skip", "Continue", "Ask later"];
    const command = "printf " + "x".repeat(150);
    const { container } = render(
      <ApprovalCard
        approval={{
          ...approval,
          title: `Allow tool: bash\nReview the output\nCommand: ${command}`,
          options,
        }}
        onAnswer={(value) => answers.push(value)}
        onCancel={() => answers.push("cancel")}
        onOpenFile={() => {}}
      />,
    );
    const toggle = screen.getByRole("button", { name: "Expand input" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(
      screen.getByRole("button", { name: "Collapse input" }).getAttribute("aria-expanded"),
    ).toBe("true");
    expect(container.querySelector("pre code")?.textContent).toBe(command);
    fireEvent.click(toggle);
    expect(answers).toEqual([]);
    expect(
      Array.from(
        container.querySelectorAll(".omp-approval-actions button"),
        (button) => button.textContent,
      ),
    ).toEqual(options);
    fireEvent.click(screen.getByText("Ask later"));
    expect(answers).toEqual(["Ask later"]);
  } finally {
    height.restore();
    style.remove();
  }
});

test("shows the whole command without an expand button when input collapsing is disabled", () => {
  const height = mockScrollHeight(120);
  const style = document.createElement("style");
  style.textContent = ".omp-approval-command { line-height: 20px }";
  document.head.append(style);
  try {
    const command = "printf " + "x".repeat(150);
    const { container } = render(
      <TranscriptPreferencesContext
        value={{ ...DEFAULT_TRANSCRIPT_PREFERENCES, inputPreviewLines: null }}
      >
        <ApprovalCard
          approval={{
            ...approval,
            title: `Allow tool: bash\nCommand: ${command}`,
          }}
          onAnswer={() => {}}
          onCancel={() => {}}
          onOpenFile={() => {}}
        />
      </TranscriptPreferencesContext>,
    );
    expect(screen.queryByRole("button", { name: /expand|collapse/i })).toBeNull();
    expect(container.querySelector("pre")?.getAttribute("data-collapsed")).toBe("false");
    expect(container.querySelector("pre code")?.textContent).toBe(command);
  } finally {
    height.restore();
    style.remove();
  }
});

test("expansion survives narrow to wide to narrow resizes", () => {
  const height = mockScrollHeight(120);
  const style = document.createElement("style");
  style.textContent = ".omp-approval-command { line-height: 20px }";
  document.head.append(style);
  const originalObserver = globalThis.ResizeObserver;
  let resizeCallback: (() => void) | undefined;
  globalThis.ResizeObserver = class {
    constructor(callback: () => void) {
      resizeCallback = callback;
    }
    observe(): void {}
    disconnect(): void {}
    unobserve(): void {}
  } as unknown as typeof ResizeObserver;
  try {
    const command = "printf " + "x".repeat(150);
    render(
      <ApprovalCard
        approval={{
          ...approval,
          title: `Allow tool: bash\nCommand: ${command}`,
        }}
        onAnswer={() => {}}
        onCancel={() => {}}
        onOpenFile={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Expand input" }));
    expect(
      screen.getByRole("button", { name: "Collapse input" }).getAttribute("aria-expanded"),
    ).toBe("true");

    // Widen the sidebar so the command fits: the toggle disappears, and
    // the explicit expansion stays recorded.
    act(() => {
      height.set(20);
      resizeCallback?.();
    });
    expect(screen.queryByRole("button", { name: /expand|collapse/i })).toBeNull();

    // Narrow it again: the toggle returns in the expanded state, and
    // the block is not collapsed.
    act(() => {
      height.set(120);
      resizeCallback?.();
    });
    expect(
      screen.getByRole("button", { name: "Collapse input" }).getAttribute("aria-expanded"),
    ).toBe("true");
    expect(document.querySelector("pre")?.getAttribute("data-collapsed")).toBe("false");
  } finally {
    height.restore();
    style.remove();
    globalThis.ResizeObserver = originalObserver as typeof ResizeObserver;
  }
});

test("eval shows language as metadata and code in an expandable block", () => {
  const height = mockScrollHeight(120);
  const style = document.createElement("style");
  style.textContent = ".omp-approval-command { line-height: 20px }";
  document.head.append(style);
  try {
    const answers: string[] = [];
    const { container } = render(
      <ApprovalCard
        approval={{
          ...approval,
          title: "Allow tool: eval\nLanguage: python\nCode:\nprint(1)\n\nprint(2)",
        }}
        onAnswer={(value) => answers.push(value)}
        onCancel={() => {}}
        onOpenFile={() => {}}
      />,
    );
    expect(screen.getByText("Language:")).toBeTruthy();
    expect(container.querySelector("pre code")?.textContent).toBe("print(1)\n\nprint(2)");
    fireEvent.click(screen.getByRole("button", { name: "Expand input" }));
    expect(answers).toEqual([]);
  } finally {
    height.restore();
    style.remove();
  }
});

test("write shows path as metadata and content in an expandable block", () => {
  const height = mockScrollHeight(120);
  const style = document.createElement("style");
  style.textContent = ".omp-approval-command { line-height: 20px }";
  document.head.append(style);
  try {
    const { container } = render(
      <ApprovalCard
        approval={{
          ...approval,
          title: "Allow tool: write\nPath: src/app.ts\nContent:\nline one\nline two",
        }}
        onAnswer={() => {}}
        onCancel={() => {}}
        onOpenFile={() => {}}
      />,
    );
    expect(container.querySelector("pre code")?.textContent).toBe("line one\nline two");
    expect(screen.getByText("src/app.ts")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Expand input" })).toBeTruthy();
  } finally {
    height.restore();
    style.remove();
  }
});

test("read and grep show formatted metadata without an input block", () => {
  const { container, rerender } = render(
    <ApprovalCard
      approval={{ ...approval, title: "Allow tool: read\nPath: src/app.ts" }}
      onAnswer={() => {}}
      onCancel={() => {}}
      onOpenFile={() => {}}
    />,
  );
  expect(container.querySelector("pre")).toBeNull();
  expect(screen.getByText("src/app.ts")).toBeTruthy();
  rerender(
    <ApprovalCard
      approval={{ ...approval, title: "Allow tool: grep\nPattern: foo\nPath: src; docs" }}
      onAnswer={() => {}}
      onCancel={() => {}}
      onOpenFile={() => {}}
    />,
  );
  expect(screen.getByText("foo")).toBeTruthy();
  expect(screen.getByText("src; docs")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /expand|collapse/i })).toBeNull();
});

test("MCP arguments show in an expandable block", () => {
  const height = mockScrollHeight(120);
  const style = document.createElement("style");
  style.textContent = ".omp-approval-command { line-height: 20px }";
  document.head.append(style);
  try {
    const { container } = render(
      <ApprovalCard
        approval={{
          ...approval,
          title: 'Allow tool: mcp__server__tool\nArguments:\n{"a": 1}',
        }}
        onAnswer={() => {}}
        onCancel={() => {}}
        onOpenFile={() => {}}
      />,
    );
    expect(container.querySelector("pre code")?.textContent).toBe('{"a": 1}');
    expect(screen.getByRole("button", { name: "Expand input" })).toBeTruthy();
  } finally {
    height.restore();
    style.remove();
  }
});

test("marker-like lines inside eval code stay part of the input", () => {
  const { container } = render(
    <ApprovalCard
      approval={{
        ...approval,
        title: "Allow tool: eval\nCode:\n# Path: not metadata\nprint('Command: also not a marker')",
      }}
      onAnswer={() => {}}
      onCancel={() => {}}
      onOpenFile={() => {}}
    />,
  );
  expect(container.querySelector("pre code")?.textContent).toBe(
    "# Path: not metadata\nprint('Command: also not a marker')",
  );
});

test("unknown formats stay readable and custom options keep their order", () => {
  const { container } = render(
    <ApprovalCard
      approval={{
        ...approval,
        title: "Allow tool: custom\nScope: workspace\nWarning: slow",
        options: ["Allow once", "Refuse", "Ask later"],
      }}
      onAnswer={() => {}}
      onCancel={() => {}}
      onOpenFile={() => {}}
    />,
  );
  expect(screen.getByText("Scope: workspace")).toBeTruthy();
  expect(screen.getByText("Warning: slow")).toBeTruthy();
  expect(container.querySelector("pre")).toBeNull();
  expect(
    Array.from(
      container.querySelectorAll(".omp-approval-actions button"),
      (button) => button.textContent,
    ),
  ).toEqual(["Allow once", "Refuse", "Ask later"]);
});

test("a plan approval hides parsed metadata and input alongside its preview", () => {
  const { container } = render(
    <ApprovalCard
      approval={{
        requestId: "plan-2",
        title:
          'Approve plan "Refactor" and start implementation?\nPath: src/app.ts\nCommand: rm -rf /tmp\nCode:\nprint("hi")\nArguments: {}\nProvider safety checks:\n1. hidden check',
        options: ["Approve and execute", "Refine plan"],
        planFilePath: "/home/me/.omp/session/PLAN.md",
      }}
      onAnswer={() => {}}
      onCancel={() => {}}
      onOpenFile={() => {}}
    />,
  );
  expect(container.querySelector("pre")).toBeNull();
  expect(screen.queryByText("src/app.ts")).toBeNull();
  expect(screen.queryByText("rm -rf /tmp")).toBeNull();
  expect(screen.queryByText("1. hidden check")).toBeNull();
  expect(screen.queryByRole("button", { name: /expand|collapse/i })).toBeNull();
  expect(screen.getByRole("button", { name: "Open plan" })).toBeTruthy();
});

test("duplicate metadata labels render without duplicate keys", () => {
  const { container } = render(
    <ApprovalCard
      approval={{
        ...approval,
        title: "Allow tool: grep\nPath: src\nPath: docs",
      }}
      onAnswer={() => {}}
      onCancel={() => {}}
      onOpenFile={() => {}}
    />,
  );
  expect(screen.getAllByText("src")).toHaveLength(1);
  expect(screen.getAllByText("docs")).toHaveLength(1);
  expect(container.querySelectorAll(".omp-approval-detail > div")).toHaveLength(2);
});

test("a native-looking folder listing inside content stays verbatim and collapses normally", () => {
  const body =
    "line one\nFolder: src — 3 entries (1 folder, 2 files)\n  - a.ts\n  - b.ts\n  … 1 more";
  const height = mockScrollHeight(120);
  const style = document.createElement("style");
  style.textContent = ".omp-approval-command { line-height: 20px }";
  document.head.append(style);
  try {
    const { container } = render(
      <ApprovalCard
        approval={{
          ...approval,
          title: `Allow tool: write\nPath: src/app.ts\nContent:\n${body}`,
        }}
        onAnswer={() => {}}
        onCancel={() => {}}
        onOpenFile={() => {}}
      />,
    );
    // Never extracted: the listing is part of the input block itself.
    expect(container.querySelector("pre code")?.textContent).toBe(body);
    expect(container.querySelector("pre")?.getAttribute("data-collapsed")).toBe("true");
    const toggle = screen.getByRole("button", { name: "Expand input" });
    fireEvent.click(toggle);
    expect(container.querySelector("pre")?.getAttribute("data-collapsed")).toBe("false");
    expect(container.querySelector("pre code")?.textContent).toBe(body);
  } finally {
    height.restore();
    style.remove();
  }
});

test("short command text and unrecognized titles stay fully visible", () => {
  const props = { onAnswer: () => {}, onCancel: () => {}, onOpenFile: () => {} };
  const { rerender, container } = render(
    <ApprovalCard {...props} approval={{ ...approval, title: "Allow tool: bash\nCommand: pwd" }} />,
  );
  expect(screen.queryByRole("button", { name: "Expand" })).toBeNull();
  expect(container.querySelector("pre code")?.textContent).toBe("pwd");
  rerender(
    <ApprovalCard
      {...props}
      approval={{ ...approval, title: "Choose a destination\nCommand: sample text" }}
    />,
  );
  // Without an `Allow tool:` heading, `Command:` stays readable text, not an input block.
  expect(container.querySelector("pre")).toBeNull();
  expect(screen.getByText("Command: sample text")).toBeTruthy();
});
