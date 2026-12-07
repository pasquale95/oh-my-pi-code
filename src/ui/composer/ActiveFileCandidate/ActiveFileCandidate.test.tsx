// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { useState } from "react";
import { ActiveFileCandidate } from "./ActiveFileCandidate";

function ActiveFileCandidateFixture() {
  const [activeFile, setActiveFile] = useState<string>();

  return (
    <>
      <button type="button" onClick={() => setActiveFile("/workspace/src/App.tsx")}>
        Choose active file
      </button>
      <ActiveFileCandidate activeFile={activeFile} onAttach={() => setActiveFile(undefined)} />
    </>
  );
}

describe("ActiveFileCandidate", () => {
  test("enables a visible candidate and hides it again after attaching", () => {
    // Arrange a candidate whose active file is controlled by a React state parent.
    render(<ActiveFileCandidateFixture />);
    const candidate = document.querySelector(".omp-active-file") as HTMLDivElement;
    const action = candidate.querySelector("button") as HTMLButtonElement;

    // Assert that no active file leaves the candidate hidden and disabled.
    expect(candidate.getAttribute("aria-hidden")).toBe("true");
    expect(action.disabled).toBe(true);

    // Act by supplying the active file through the parent state control.
    fireEvent.click(screen.getByRole("button", { name: "Choose active file" }));

    // Assert that the active file makes the candidate visible and attachable.
    const attach = screen.getByRole("button", { name: "Attach /workspace/src/App.tsx" });
    expect(candidate.getAttribute("aria-hidden")).toBe("false");
    expect(attach.hasAttribute("disabled")).toBe(false);
    expect(screen.getByText("App.tsx")).toBeTruthy();

    // Act by attaching the visible candidate.
    fireEvent.click(attach);

    // Assert that the attachment action returns the candidate to its disabled hidden state.
    expect(candidate.getAttribute("aria-hidden")).toBe("true");
    expect(action.disabled).toBe(true);
    expect(screen.queryByText("App.tsx")).toBeNull();
  });
});
