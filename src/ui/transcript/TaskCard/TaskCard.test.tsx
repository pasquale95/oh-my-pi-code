// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { render, waitFor } from "@testing-library/react";
import { expect, test } from "bun:test";
import type { SubagentSnapshot } from "../../../protocol/host-state";
import { TaskCard } from "./TaskCard";

const worker: SubagentSnapshot = {
  id: "ContractScout-2",
  index: 0,
  agent: "scout",
  status: "running",
  task: "Read ports/cli.ts",
  parentToolCallId: "task-1",
  currentTool: "read",
};

const args = {
  context: "Shared contract",
  tasks: [{ name: "ContractScout", task: worker.task }],
};

test("a registered worker row opens its subagent and shows its running activity", () => {
  // A worker the CLI registered names the subagent the transcript opens.
  const view = render(<TaskCard args={args} status="Running" subagents={[worker]} />);
  const row = view.getByRole("button", { name: /ContractScout/ });

  // The row shows the name the CLI assigned, not the requested one it made unique.
  expect(row.querySelector(".omp-subagent-name")?.textContent).toBe("ContractScout-2");

  // The row identifies the worker and shows what it is doing while it runs.
  expect(row.getAttribute("data-subagent-id")).toBe("ContractScout-2");
  expect(row.textContent).toContain("read");

  // Once finished, the run's outcome replaces the activity and the row keeps its identity.
  view.rerender(
    <TaskCard args={args} status="Completed" subagents={[{ ...worker, status: "completed" }]} />,
  );
  expect(view.getByRole("button", { name: /ContractScout/ })).toBe(row);
  expect(row.textContent).not.toContain("read");
});

test("a row's second line always has content, from launch to finish", () => {
  // Before the CLI reports the worker, and while it is silent, the line shows running dots.
  const view = render(<TaskCard args={args} status="running" subagents={[]} />);
  const line = () => view.container.querySelector(".omp-subagent-activity");
  expect(line()?.querySelector(".omp-running-dots")).not.toBeNull();
  const show = (change: Partial<SubagentSnapshot>) =>
    view.rerender(<TaskCard args={args} status="running" subagents={[{ ...worker, ...change }]} />);
  show({ currentTool: undefined });
  expect(line()?.querySelector(".omp-running-dots")).not.toBeNull();

  // Activity replaces the dots.
  show({});
  expect(line()?.textContent).toBe("read");
  expect(line()?.querySelector(".omp-running-dots")).toBeNull();

  // A finished worker says how it ended, with its run time when omp reported one.
  show({ status: "completed", durationMs: 92_000 });
  expect(line()?.textContent).toBe("Completed · 1m32s");
  show({ status: "failed", durationMs: 5_000 });
  expect(line()?.textContent).toBe("Failed · 5s");
  show({ status: "aborted", durationMs: 0 });
  expect(line()?.textContent).toBe("Aborted");

  // A launch that ended without ever reporting its worker keeps the line too.
  view.rerender(<TaskCard args={args} status="completed" subagents={[]} />);
  expect(line()?.textContent).toBe("Status unavailable");
});

test("a worker without a registry id cannot be opened", () => {
  // Before the CLI reports the worker there is nothing to open.
  const view = render(<TaskCard args={args} status="Running" subagents={[]} />);

  // The assignment is listed, but not as a button.
  expect(view.queryByRole("button", { name: /ContractScout/ })).toBeNull();
  expect(view.getByText("ContractScout")).toBeTruthy();
});

test("a worker row shows its agent profile and the model omp reported", async () => {
  // A running worker can receive its model after the row appears.
  const catalog = {
    findModel: (provider: string | undefined, id: string) =>
      Promise.resolve(
        provider === "openai" && id === "gpt-6-luna"
          ? ({ provider, id, name: "GPT-6 Luna" } as never)
          : undefined,
      ),
  };
  const view = render(
    <TaskCard args={args} status="Running" subagents={[worker]} catalog={catalog} />,
  );

  // The model shows by its catalog name; the profile stays distinct from the model role.
  view.rerender(
    <TaskCard
      args={args}
      status="Running"
      subagents={[{ ...worker, model: "openai/gpt-6-luna", modelRole: "smol" }]}
      catalog={catalog}
    />,
  );
  const row = view.getByRole("button", { name: /ContractScout/ });
  expect(row.textContent).toContain("Scout");
  expect(row.textContent).not.toContain("Fast");
  expect(row.textContent).not.toContain("Running");
  await waitFor(() => expect(row.textContent).toContain("GPT-6 Luna"));
});
