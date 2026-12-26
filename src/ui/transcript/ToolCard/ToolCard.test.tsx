// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { readySnapshot } from "../../../../test/fixtures/host-state";
import { HostStore } from "../../state/store";
import type { OmpToolViewData } from "../rendering/vendor/tool-views.d";
import { Transcript } from "../Transcript/Transcript";
import { ToolCard } from "./ToolCard";

// happy-dom globals are registered via the CLI preload (see
// Composer.test.tsx's header note). The vendored <omp-tool-view> bundle is
// not loaded under test — a stub records every `.data` assignment, so these
// tests pin the payload shape the bundle's views actually read: they iterate
// `result.content` and would throw (unmounting the card's inner React root,
// leaving it blank) on a bare string or bare content array.
class StubToolView extends HTMLElement {
  static assignments: OmpToolViewData[] = [];
  set data(value: OmpToolViewData) {
    StubToolView.assignments.push(value);
  }
  get data(): OmpToolViewData | undefined {
    return StubToolView.assignments.at(-1);
  }
}
if (!customElements.get("omp-tool-view")) {
  customElements.define("omp-tool-view", StubToolView);
}

const ARGS = { pattern: "**/sample.ts" };
/**
 * What the wire actually carries on a toolResult message.
 */
const CONTENT = [{ type: "text", text: "testworkspace/sample.ts" }];

/**
 * The `content` array the views iterate, from the last recorded assignment.
 *
 * @returns the assigned result's content array, or undefined if absent
 */
function lastContent(): unknown {
  const result = StubToolView.assignments.at(-1)?.result;
  if (result && typeof result === "object" && "content" in result) {
    return result.content;
  }

  return undefined;
}

describe("ToolCard", () => {
  test("offers to open the input only when the call's arguments are known", () => {
    const opened: [string, string][] = [];
    const onOpen = (toolCallId: string, section: string) => opened.push([toolCallId, section]);

    // A result whose call is missing has no input to open.
    const orphan = render(
      <ToolCard toolCallId="orphan" name="bash" args={undefined} onOpenToolOutput={onOpen} />,
    );
    expect(orphan.queryByRole("button", { name: "Open input in editor" })).toBeNull();
    orphan.unmount();

    // A known call asks the host for its input, not its output.
    const view = render(
      <ToolCard toolCallId="call" name="bash" args={{ command: "ls" }} onOpenToolOutput={onOpen} />,
    );
    fireEvent.click(view.getByRole("button", { name: "Open input in editor" }));
    expect(opened).toEqual([["call", "input"]]);
  });

  test("a failed Todo starts closed and shows only the CLI output when opened", () => {
    // A rejected append retains the completed snapshot returned by the CLI.
    const output =
      "Errors: Missing phase name for append operation\nRemaining items: none.\n" +
      'Overall: 1/1 done, 0 open.\nActive phase 1/1 "Design" (1/1).\n' +
      "  Design:\n    - [X] Inspect source";
    const content = [{ type: "text", text: output }];
    const view = render(
      <ToolCard
        toolCallId="failed-todo"
        name="todo"
        args={{ op: "append", items: ["Implement change"] }}
        result={{
          content,
          details: {
            op: "append",
            storage: "session",
            phases: [
              { name: "Design", tasks: [{ content: "Inspect source", status: "completed" }] },
            ],
          },
        }}
        isError
      />,
    );

    // Failed calls keep the original output without adding a second checklist.
    const details = view.container.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")?.textContent).toContain("Failed");
    details.open = true;
    expect(view.queryByLabelText("Completed: Inspect source")).toBeNull();
    expect(view.getByText("Failed")).toBeTruthy();
    expect(details.querySelector("pre")?.textContent).toBe(output);
  });

  test.each([
    ["skill://ponytail", true],
    ["/Users/me/.agents/skills/ponytail/SKILL.md", true],
    ["C:\\skills\\ponytail\\SKILL.md:1-20", true],
    ["src/read.ts", false],
    ["docs/SKILL.md.backup", false],
  ])("derives skill presentation for %s", (path, isSkill) => {
    const args = { path, i: "Read instructions" };
    const view = render(<ToolCard toolCallId="read-skill" name="read" args={args} />);
    const details = view.container.querySelector("details")!;

    expect(view.container.querySelector(".omp-tool-name")?.textContent).toBe(
      isSkill ? "Skill" : "read",
    );
    expect(details.open).toBe(!isSkill);
    expect(details.querySelector(".omp-tool-intent")?.textContent).toBe(
      isSkill ? "ponytail" : "Read instructions",
    );

    // Skill reads hide their invocation input but keep the rendered output once a result lands.
    details.open = true;
    view.rerender(<ToolCard toolCallId="read-skill" name="read" args={args} result={CONTENT} />);
    expect(details.open).toBe(true);
    expect(details.querySelector<HTMLElement>(".omp-tool-input")?.hidden).toBe(isSkill);
    expect(details.querySelector<HTMLElement>(".omp-tool-output")?.hidden).toBe(false);
  });

  test("ask replaces the generic view with a persisted form recap at the tool position", () => {
    StubToolView.assignments = [];
    const view = render(
      <ToolCard
        toolCallId="ask-1"
        name="ask"
        args={{ html: '<form><label>Storage? <input name="storage"></label></form>' }}
        result={{
          content: [{ type: "text", text: "Storage?: SQLite" }],
          details: { answers: [{ name: "storage", question: "Storage?", answer: "SQLite" }] },
        }}
      />,
    );
    expect(view.container.querySelector('[data-tool-call-id="ask-1"] .omp-ask-recap')).toBeTruthy();
    expect(view.container.textContent).toContain("Answered");
    expect(view.container.textContent).toContain("SQLite");
    expect(view.container.querySelector("omp-tool-view")).toBeNull();
    expect(StubToolView.assignments).toEqual([]);
  });

  test("a wire content array is wrapped so the views can iterate result.content", () => {
    StubToolView.assignments = [];
    render(<ToolCard toolCallId="t1" name="glob" args={ARGS} result={CONTENT} isError={false} />);

    expect(lastContent()).toEqual(CONTENT);
    expect(StubToolView.assignments.at(-1)).toMatchObject({ running: false });
  });

  test("a string result is wrapped as a text content part", () => {
    StubToolView.assignments = [];
    render(<ToolCard toolCallId="t2" name="bash" args={{ command: "ls" }} result="a.ts\nb.ts" />);

    expect(lastContent()).toEqual([{ type: "text", text: "a.ts\\nb.ts" }]);
  });

  test("a result-less call is running, with partial output as plain text", () => {
    StubToolView.assignments = [];
    // Streamed updates carry their parts inside a `{ content, details }` object.
    render(
      <ToolCard
        toolCallId="t3"
        name="glob"
        args={ARGS}
        partialResult={{ content: CONTENT, details: {} }}
      />,
    );

    expect(StubToolView.assignments.at(-1)).toMatchObject({
      running: true,
      partial: "testworkspace/sample.ts",
      result: undefined,
    });
  });

  test("an errored result carries isError on the result object the views read", () => {
    StubToolView.assignments = [];
    render(<ToolCard toolCallId="t4" name="write" args={ARGS} result={CONTENT} isError />);

    expect(StubToolView.assignments.at(-1)?.result).toMatchObject({ isError: true });
  });

  test("pending approval hides the vendor host without replacing its element", () => {
    StubToolView.assignments = [];
    const { container, getByText, queryByText, rerender } = render(
      <ToolCard
        toolCallId="approval-1"
        name="bash"
        args={ARGS}
        approval={<button>Allow</button>}
      />,
    );
    const element = container.querySelector("omp-tool-view");
    const host = element?.parentElement;
    expect(host?.hidden).toBe(true);
    expect(container.querySelector(".codicon-shield")).not.toBeNull();
    expect(getByText("Awaiting approval")).toBeTruthy();

    rerender(<ToolCard toolCallId="approval-1" name="bash" args={ARGS} />);
    expect(host?.hidden).toBe(false);
    expect(container.querySelector("omp-tool-view")).toBe(element);
    expect(queryByText("Awaiting approval")).toBeNull();
    expect(queryByText("Allow")).toBeNull();
    expect(StubToolView.assignments.at(-1)?.running).toBe(true);
  });

  test("a final result ends the waiting state without hiding an unanswered approval", () => {
    const { container, queryByText, getByText } = render(
      <ToolCard
        toolCallId="approval-2"
        name="bash"
        args={ARGS}
        result={CONTENT}
        approval={<button>Allow</button>}
      />,
    );
    expect(container.querySelector("omp-tool-view")?.parentElement?.hidden).toBe(false);
    expect(queryByText("Awaiting approval")).toBeNull();
    expect(getByText("Allow")).toBeTruthy();
  });

  test("saved denied results restore a not-executed status without a local approval", () => {
    for (const result of [
      "Tool call denied by user: bash",
      [{ type: "text", text: "Tool call denied by user: bash" }],
      {
        content: [{ type: "text", text: "Tool call denied by user: bash" }],
        details: { saved: true },
      },
    ]) {
      const { getByText, unmount } = render(
        <ToolCard toolCallId="denied-1" name="bash" args={ARGS} result={result} isError />,
      );
      expect(getByText("Denied — not executed")).toBeTruthy();
      expect(StubToolView.assignments.at(-1)?.result).toMatchObject({ isError: true });
      expect(lastContent()).toEqual([{ type: "text", text: "Tool call denied by user: bash" }]);
      unmount();
    }
  });

  test("ordinary failures and successful denial-like output are not labeled denied", () => {
    for (const [result, isError] of [
      ["Command failed", true],
      ["Tool call denied by user: edit", true],
      ["Tool call denied by user: bash\nmore output", true],
      ["Tool call denied by user: bash", false],
    ] as const) {
      const { queryByText, unmount } = render(
        <ToolCard
          toolCallId="not-denied"
          name="bash"
          args={ARGS}
          result={result}
          isError={isError}
        />,
      );
      expect(queryByText("Denied — not executed")).toBeNull();
      expect(StubToolView.assignments.at(-1)?.result).toMatchObject({ isError });
      unmount();
    }
  });

  test("a call rendered inline is not duplicated by its toolResult entry or the active list", () => {
    const snapshot = readySnapshot({
      entries: [
        {
          type: "message",
          id: "e1",
          parentId: null,
          timestamp: "2024-01-01T00:00:00.000Z",
          message: {
            role: "assistant",
            content: [{ type: "toolCall", id: "tc1", name: "glob", arguments: ARGS }],
            model: "m",
            usage: {
              input: 1,
              output: 1,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 2,
              cost: { total: 0 },
            },
            stopReason: "toolUse",
            timestamp: 1,
          },
        },
        {
          type: "message",
          id: "e2",
          parentId: null,
          timestamp: "2024-01-01T00:00:01.000Z",
          message: {
            role: "toolResult",
            toolCallId: "tc1",
            toolName: "glob",
            content: [{ type: "text", text: "testworkspace/sample.ts" }],
            isError: false,
            timestamp: 1,
          },
        },
      ],
      activeTools: [{ toolCallId: "tc1", name: "glob", args: ARGS }],
    });
    const store = new HostStore();
    store.handleMessage({ kind: "snapshot", state: snapshot });
    const { container } = render(
      <Transcript store={store} density="comfortable" collapseThinking />,
    );

    expect(container.querySelectorAll("omp-tool-view")).toHaveLength(1);
  });

  test("Task completion follows linked workers rather than the launch result", () => {
    // A returned launch result does not finish a worker that is still running.
    const worker = {
      id: "ContractScout",
      index: 0,
      agent: "scout",
      status: "running" as const,
      task: "Read ports/cli.ts",
      parentToolCallId: "task-1",
      currentTool: "read",
    };
    const args = {
      context: "Shared contract",
      tasks: [{ name: "ContractScout", task: worker.task }],
    };
    const view = render(
      <ToolCard
        toolCallId="task-1"
        name="task"
        args={args}
        result="Started"
        subagents={[worker]}
      />,
    );
    expect(view.container.firstElementChild?.getAttribute("data-omp-card-state")).toBe("running");
    const row = view.container.querySelector(".omp-subagent")!;
    expect(row.textContent).toContain("read");

    // Lifecycle updates keep the same worker row while replacing its live activity.
    view.rerender(
      <ToolCard
        toolCallId="task-1"
        name="task"
        args={args}
        result="Started"
        subagents={[{ ...worker, status: "completed", description: "Collected contract facts" }]}
      />,
    );
    expect(view.container.querySelector(".omp-subagent")).toBe(row);
    expect(view.container.firstElementChild?.getAttribute("data-omp-card-state")).toBe("success");
    expect(row.textContent).not.toContain("read");
    expect(row.textContent).toContain("ContractScout");
  });
});
