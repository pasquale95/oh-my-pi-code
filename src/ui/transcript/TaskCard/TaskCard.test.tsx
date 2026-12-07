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

  // Once finished, the activity line goes away and the row keeps its identity.
  view.rerender(
    <TaskCard args={args} status="Completed" subagents={[{ ...worker, status: "completed" }]} />,
  );
  expect(view.getByRole("button", { name: /ContractScout/ })).toBe(row);
  expect(row.textContent).not.toContain("read");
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
