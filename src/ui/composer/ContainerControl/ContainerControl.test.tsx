// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { useState } from "react";
import type { ContainerDetails } from "../../../protocol/container";
import { ContainerControl } from "./ContainerControl";

const DETAILS: ContainerDetails = {
  name: "omp-0123456789abcdef",
  runtime: "docker",
  image: "ghcr.io/example/omp:1",
  brokerPort: 4321,
  mounts: [
    { containerPath: "/work", hostPath: "/work", flags: ["rw"], source: "automatic" },
    { containerPath: "/cfg", hostPath: "/cfg", flags: ["ro"], source: "global" },
    { containerPath: "/data", hostPath: "/Users/me/data", flags: ["ro", "z"], source: "project" },
    { containerPath: "/shared", hostPath: "/shared", flags: ["z"], source: "project" },
    { containerPath: "/state", volume: "omp-container-state", flags: [], source: "state" },
  ],
};

/**
 * Renders the control with its own open state, as the dock does.
 *
 * @param props the details to show
 * @param props.details the container the tab runs in
 * @returns the control
 */
function Harness({ details }: { details: ContainerDetails }) {
  const [isOpen, setOpen] = useState(false);

  return (
    <ContainerControl
      details={details}
      isOpen={isOpen}
      onToggle={() => setOpen((open) => !open)}
      onClose={() => setOpen(false)}
    />
  );
}

test("the container button opens a popover with the container and its mounts by group", () => {
  // The popover is closed until the package button is clicked.
  const view = render(<Harness details={DETAILS} />);
  const button = view.getByRole("button", { name: "Running in a container" });
  expect(button.querySelector(".codicon-package")).not.toBeNull();
  expect(view.queryByRole("dialog")).toBeNull();
  fireEvent.click(button);

  // It shows the container name, the runtime, the image and the broker address.
  const dialog = view.getByRole("dialog", { name: "Container" });
  expect(dialog.querySelector(".omp-container-name")?.textContent).toBe("omp-0123456789abcdef");
  const stats = [...dialog.querySelectorAll(".omp-stat-row")].map((row) => [
    row.querySelector(".omp-stat-label")?.textContent,
    row.querySelector(".omp-stat-value")?.textContent,
  ]);
  expect(stats).toEqual([
    ["Runtime", "docker"],
    ["Image", "ghcr.io/example/omp:1"],
    ["Host broker", "127.0.0.1:4321"],
  ]);

  // Mounts are grouped by source, each row with its path, access and any differing origin.
  const groups = [...dialog.querySelectorAll(".omp-container-group")].map((group) => ({
    title: group.querySelector(".omp-stat-heading")?.textContent,
    rows: [...group.querySelectorAll(".omp-container-mount")].map((row) => [
      row.querySelector(".omp-container-mount-path")?.textContent,
      row.querySelector(".omp-container-mount-access")?.textContent,
      row.querySelector(".omp-container-mount-origin")?.textContent,
    ]),
  }));
  expect(groups).toEqual([
    { title: "Workspace", rows: [["/work", "rw", undefined]] },
    {
      title: "Project mounts",
      rows: [
        ["/data", "ro,z", "/Users/me/data"],
        ["/shared", "z", undefined],
      ],
    },
    { title: "Global mounts", rows: [["/cfg", "ro", undefined]] },
    { title: "omp state", rows: [["/state", "volume", "omp-container-state"]] },
  ]);

  // Every bind without `ro` carries the writable marker, `:z` included; volumes and `ro` do not.
  const writable = [...dialog.querySelectorAll(".omp-container-mount-access[data-writable]")];
  expect(writable.map((tag) => tag.textContent)).toEqual(["rw", "z"]);
});

test("the popover says the host broker is off when no port is set", () => {
  const view = render(<Harness details={{ ...DETAILS, brokerPort: undefined }} />);
  fireEvent.click(view.getByRole("button", { name: "Running in a container" }));
  expect(view.getByRole("dialog").textContent).toContain("Off");
  expect(view.getByRole("dialog").textContent).not.toContain("127.0.0.1");
});

test("Escape closes the popover", () => {
  const view = render(<Harness details={DETAILS} />);
  fireEvent.click(view.getByRole("button", { name: "Running in a container" }));
  fireEvent.keyDown(view.getByRole("dialog"), { key: "Escape" });
  expect(view.queryByRole("dialog")).toBeNull();
});
