// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, render, screen } from "@testing-library/react";
import { expect, test } from "bun:test";
import { readySnapshot } from "../../../../test/fixtures/host-state";
import { HostStore } from "../../state/store";
import { useValidatedMentions } from "./use-validated-mentions";

/**
 * Exposes confirmed file references as user-visible text for race checks.
 * @param props the draft and host connection
 * @returns the confirmed paths
 */
function Harness({ text, store }: { text: string; store: HostStore }) {
  const paths = useValidatedMentions(text, store);
  return <output data-testid="confirmed">{[...paths].join(",")}</output>;
}

test("discards pending results after edits and conversation replacement", async () => {
  // Hold replies so edits and replacements can overtake validation.
  const replies: Array<(paths: readonly string[]) => void> = [];
  const store = new HostStore();
  store.validateMentionPaths = () => {
    const { promise, resolve } = Promise.withResolvers<readonly string[]>();
    replies.push(resolve);
    return promise;
  };
  const view = render(<Harness text="@old.ts" store={store} />);
  expect(screen.getByTestId("confirmed").textContent).toBe("");

  // Only the latest input may acquire a chip, even with reverse delivery.
  view.rerender(<Harness text="@new.ts" store={store} />);
  await act(async () => replies[1]!(["new.ts"]));
  expect(screen.getByTestId("confirmed").textContent).toBe("new.ts");
  await act(async () => replies[0]!(["old.ts"]));
  expect(screen.getByTestId("confirmed").textContent).toBe("new.ts");

  // A replacement revokes old confirmations before the new host check completes.
  act(() => store.handleMessage({ kind: "snapshot", state: readySnapshot() }));
  expect(screen.getByTestId("confirmed").textContent).toBe("");
  await act(async () => replies[2]!([]));
  expect(screen.getByTestId("confirmed").textContent).toBe("");
});

test("typing prose after a confirmed mention keeps its chip without a new request", async () => {
  // Confirm one reference, then edit only the surrounding words.
  const requests: (readonly string[])[] = [];
  const store = new HostStore();
  store.validateMentionPaths = async (paths) => {
    requests.push(paths);
    return paths;
  };
  const view = render(<Harness text="see @a.ts" store={store} />);
  await act(async () => {});
  expect(screen.getByTestId("confirmed").textContent).toBe("a.ts");

  // The chip stays visible and the host is not asked again.
  view.rerender(<Harness text="see @a.ts and explain it" store={store} />);
  expect(screen.getByTestId("confirmed").textContent).toBe("a.ts");
  await act(async () => {});
  expect(requests).toEqual([["a.ts"]]);
});

test("leaves failed validation as plain text", async () => {
  // A host failure must not produce a chip or an unhandled rejection.
  const store = new HostStore();
  store.validateMentionPaths = async () => {
    throw new Error("unavailable");
  };
  await act(async () => {
    render(<Harness text="@missing.ts" store={store} />);
  });
  expect(screen.getByTestId("confirmed").textContent).toBe("");
});
