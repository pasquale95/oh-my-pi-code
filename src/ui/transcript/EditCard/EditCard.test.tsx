// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { StepWholeContext } from "../helpers/work-context";
import { ToolCard } from "../ToolCard/ToolCard";
import { EditCard } from "./EditCard";

/**
 * Builds omp's result for one changed file.
 *
 * @param name the file's name
 * @param extra facts that replace the defaults
 * @returns the per-file entry
 */
function changed(name: string, extra: object = {}) {
  return { path: `/work/${name}`, diff: "-7|old\n+7|new", firstChangedLine: 7, ...extra };
}

/**
 * Renders a finished edit of the given files.
 *
 * @param files the per-file entries
 * @param props extra properties of the tool card
 * @returns the rendered card and its file rows
 */
function renderEdit(files: ReturnType<typeof changed>[], props: object = {}) {
  const view = render(
    <ToolCard
      toolCallId="edit-1"
      name="edit"
      args={{ edits: files.map((file) => ({ path: file.path.slice("/work/".length) })) }}
      result={{
        content: [{ type: "text", text: "whole result" }],
        details: { perFileResults: files },
      }}
      {...props}
    />,
  );
  const rows = () => [
    ...view.container.querySelectorAll<HTMLDetailsElement>("details.omp-edit-file"),
  ];

  return { ...view, rows };
}

test("a lone file has its diff under the heading, without a row", () => {
  // A card for one changed file.
  const { container, rows, getByText } = renderEdit([changed("a.ts")]);

  // The diff shows directly, with no file row.
  expect(rows()).toHaveLength(0);
  expect(getByText("a.ts")).toBeTruthy();
  expect(container.querySelectorAll(".omp-diff-row")).toHaveLength(2);
});

test("up to three files start open; more start closed, except one that failed", () => {
  // Three changed files.
  const small = renderEdit(["a.ts", "b.ts", "c.ts"].map((name) => changed(name)));

  // All of them start open.
  expect(small.rows().map((row) => row.open)).toEqual([true, true, true]);
  small.unmount();

  // Four files, the last of which failed.
  const failed = changed("d.ts", { diff: "", isError: true, errorText: "No match found" });
  const large = renderEdit([...["a.ts", "b.ts", "c.ts"].map((name) => changed(name)), failed], {
    isError: true,
  });

  // Only the failed one starts open, with its own error.
  expect(large.rows().map((row) => row.open)).toEqual([false, false, false, true]);
  expect(large.getByText("No match found")).toBeTruthy();
  expect(large.queryByText("whole result")).toBeNull();

  // A row opens its own diff in place and leaves the others alone.
  fireEvent.click(large.rows()[1]!.querySelector("summary")!);

  // That row opens beside the failed one.
  expect(large.rows().map((row) => row.open)).toEqual([false, true, false, true]);
});

test("a file with a rejected part starts open in a long list, beside the part that applied", () => {
  // omp does not mark such a file as failed, because the rest of its edit landed.
  const partly = changed("d.ts", { rejected: "Operation 2 did not match" });
  const files = [...["a.ts", "b.ts", "c.ts"].map((name) => changed(name)), partly];
  const { rows, getByText } = renderEdit(files, { isError: true });

  // Only the partly rejected file is open, with both its error and its diff.
  expect(rows().map((row) => row.open)).toEqual([false, false, false, true]);
  expect(getByText("Operation 2 did not match")).toBeTruthy();
  expect(rows()[3]!.querySelectorAll(".omp-diff-row")).toHaveLength(2);
});

test("the path opens the file at its first change, unless the file is deleted", () => {
  // A changed file and a deleted file.
  const opened: unknown[] = [];
  const { rows, getByRole } = renderEdit([changed("a.ts"), changed("b.ts", { op: "delete" })], {
    onOpenFile: (...call: unknown[]) => opened.push(call),
  });

  // The reader clicks the path of the changed file.
  fireEvent.click(getByRole("button", { name: "a.ts" }));

  // It opens at the first change, and the deleted path is not a button.
  expect(opened).toEqual([["/work/a.ts", 7]]);
  expect(rows()[1]!.querySelector("button")).toBeNull();
});

test("the code of a diff is colored for the file's language and keeps its text", () => {
  // A diff of code that contains markup characters.
  const diff = '-7|const a = "<b>";\n+7|const a = 1; // <i>';
  const { container } = renderEdit([changed("a.ts", { diff })]);
  const code = [...container.querySelectorAll(".omp-diff-row > :last-child")];

  // Every line is colored and its text is unchanged.
  expect(code.map((line) => line.textContent)).toEqual(['const a = "<b>";', "const a = 1; // <i>"]);
  expect(code.every((line) => line.querySelector("[class^='omp-tk-']"))).toBe(true);
});

test("a folded card colors its diff only once it opens", () => {
  // A card that can be folded or whole.
  const card = (isWhole: boolean) => (
    <StepWholeContext.Provider value={isWhole}>
      <EditCard
        args={{ path: "a.ts" }}
        result={{ details: changed("a.ts", { diff: "+7|const a = 1;" }) }}
        message=""
        isSettled
        isError={false}
        hidden={false}
      />
    </StepWholeContext.Provider>
  );
  const { container, rerender } = render(card(false));

  // Folded, the diff has no colors.
  expect(container.querySelector("[class^='omp-tk-']")).toBeNull();

  // The card opens.
  rerender(card(true));

  // The diff is colored.
  expect(container.querySelector("[class^='omp-tk-']")).toBeTruthy();
});

test("a long diff is cut until the reader asks for the rest", () => {
  // A diff longer than the card shows at first.
  const diff = Array.from({ length: 30 }, (_, index) => `+${index + 1}|line`).join("\n");
  const { container, getByRole } = renderEdit([changed("a.ts", { diff })]);

  // Only the first part shows.
  expect(container.querySelectorAll(".omp-diff-row")).toHaveLength(20);

  // The reader asks for the rest.
  fireEvent.click(getByRole("button", { name: "10 more lines" }));

  // The whole diff shows.
  expect(container.querySelectorAll(".omp-diff-row")).toHaveLength(30);
});

test("a failure no file explains shows what omp rejected, or else the result's text", () => {
  // An edit of two files that ended in an error.
  const args = { edits: [{ path: "a.ts" }, { path: "b.ts" }] };
  const content = [{ type: "text", text: "whole result" }];
  const props = { toolCallId: "edit-1", name: "edit", args, isError: true };

  const partly = {
    content,
    details: { rejected: "b.ts: no match", perFileResults: [changed("a.ts")] },
  };

  // A result that names what omp rejected.
  const view = render(<ToolCard {...props} result={partly} />);

  // The rejection shows instead of the whole result.
  expect(view.getByText("b.ts: no match")).toBeTruthy();
  expect(view.queryByText("whole result")).toBeNull();

  // The result carries only text.
  view.rerender(<ToolCard {...props} result={content} />);

  // The text shows, with the files it was about.
  expect(view.getByText("whole result")).toBeTruthy();
  expect(view.getByText("a.ts, b.ts")).toBeTruthy();
});

test("a running edit lists its files, and an approval replaces the card", () => {
  // A running edit of two files.
  const props = {
    toolCallId: "edit-1",
    name: "apply_patch",
    args: { edits: [{ path: "a.ts" }, { path: "b.ts" }] },
  };
  const view = render(<ToolCard {...props} />);

  // Both files are listed, neither as a fold.
  expect(view.container.querySelectorAll(".omp-edit-file")).toHaveLength(2);
  expect(view.container.querySelectorAll("details.omp-edit-file")).toHaveLength(0);

  // An approval arrives.
  view.rerender(<ToolCard {...props} approval={<button>Allow</button>} />);

  // The approval shows in place of the card.
  expect(view.container.querySelector<HTMLElement>(".omp-tool-details")!.hidden).toBe(true);
  expect(view.getByText("Allow")).toBeTruthy();
});
