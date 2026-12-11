// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import type { SessionStatsSummary } from "../../../protocol/webview-messages";
import type { HostStore } from "../../state/store";
import { SessionTotals } from "./SessionTotals";

const BASE_STATS: SessionStatsSummary = {
  userMessages: 1,
  assistantMessages: 1,
  toolCalls: 0,
  totalMessages: 2,
  tokens: { input: 10, output: 20, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 30 },
  cost: 0,
};

/**
 * Builds a store double that answers the stats request with the given totals.
 *
 * @param stats the totals the host reports
 * @returns the store the component reads from
 */
function storeWith(stats: SessionStatsSummary): HostStore {
  return { requestSessionStats: () => Promise.resolve(stats) } as unknown as HostStore;
}

afterEach(cleanup);

describe("SessionTotals AI credits", () => {
  test("shows reported credits, marked as a minimum when some calls never reported", async () => {
    render(
      <SessionTotals
        store={storeWith({ ...BASE_STATS, aiu: { nano: 1_250_000_000, unknownCalls: 2 } })}
      />,
    );

    expect(await screen.findByText("AI credits")).toBeDefined();
    expect(screen.getByText("1.2500+")).toBeDefined();
  });

  test("shows exact credits when every call reported its charge", async () => {
    render(
      <SessionTotals
        store={storeWith({ ...BASE_STATS, aiu: { nano: 5_000_000, unknownCalls: 0 } })}
      />,
    );

    expect(await screen.findByText("0.0050")).toBeDefined();
  });

  test("hides the row when the provider reports no credits", async () => {
    render(<SessionTotals store={storeWith(BASE_STATS)} />);

    await screen.findByText("Session totals");
    expect(screen.queryByText("AI credits")).toBeNull();
  });
});

describe("SessionTotals missing token counts", () => {
  test("marks token and cost totals as a minimum, even when no cost was reported", async () => {
    render(<SessionTotals store={storeWith({ ...BASE_STATS, tokensMissingCalls: 1 })} />);

    expect(await screen.findByText("10+ / 20+")).toBeDefined();
    expect(screen.getByText("0+ / 0+")).toBeDefined();
    expect(screen.getByText("$0.0000+")).toBeDefined();
  });

  test("shows exact totals when every call reported its token counts", async () => {
    render(<SessionTotals store={storeWith(BASE_STATS)} />);

    expect(await screen.findByText("10 / 20")).toBeDefined();
    expect(screen.getByText("—")).toBeDefined();
  });
});
