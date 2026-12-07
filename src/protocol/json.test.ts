// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { isRecord } from "./json";

describe("isRecord", () => {
  test("accepts objects and rejects non-record JSON values", () => {
    expect(isRecord({ type: "response" })).toBeTrue();
    expect(isRecord(Object.create(null))).toBeTrue();
    expect(isRecord(null)).toBeFalse();
    expect(isRecord([])).toBeFalse();
    expect(isRecord("response")).toBeFalse();
  });
});
