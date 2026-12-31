// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import type { SubagentSnapshot } from "../../../protocol/host-state";
import { compareSubagents } from "./compare-subagents";

const worker = { agent: "task", status: "completed", index: 0 } as const;

test("both launch orders keep ties stable and unknown tasks last", () => {
  // One call is outside the available history; another worker has no parent ID.
  const workers: SubagentSnapshot[] = [
    { ...worker, id: "B", parentToolCallId: "hidden" },
    { ...worker, id: "C", launchRank: 1 },
    { ...worker, id: "E", index: 1, launchRank: 1 },
    { ...worker, id: "D", launchRank: 0 },
    { ...worker, id: "A", index: 1 },
  ];

  // Reversing the batch order must not reverse the unranked tail.
  for (const order of ["newestFirst", "oldestFirst"] as const) {
    const sorted = workers.toSorted((left, right) => compareSubagents(left, right, order));
    expect(sorted.map(({ id }) => id)).toEqual(
      order === "newestFirst" ? ["C", "E", "D", "B", "A"] : ["D", "C", "E", "B", "A"],
    );
  }
});

test("name order compares the displayed segment first and breaks ties by full ID", () => {
  const name = "Alpha-" + "Ångström".repeat(40);
  const workers = [`Z.${name}`, "A.Zebra", `B.${name}`].map((id) => ({ ...worker, id }));
  workers.sort((left, right) => compareSubagents(left, right, "alphabetical"));
  expect(workers.map(({ id }) => id)).toEqual([`B.${name}`, `Z.${name}`, "A.Zebra"]);
});
