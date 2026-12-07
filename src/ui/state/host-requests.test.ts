// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import type {
  ConversationIntent,
  MentionCatalog,
  ModelSummary,
  SessionListItem,
  SessionStatsSummary,
} from "../../protocol/webview-messages";
import { HostRequests } from "./host-requests";

const MODELS: readonly ModelSummary[] = [
  {
    id: "model-a",
    name: "Model A",
    provider: "provider",
    contextWindow: 1000,
    reasoning: false,
    cost: { input: 1, output: 2 },
  },
];

const STATS: SessionStatsSummary = {
  userMessages: 1,
  assistantMessages: 2,
  toolCalls: 3,
  totalMessages: 6,
  tokens: { input: 10, output: 20, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 30 },
  cost: 0.5,
};

const SESSIONS: readonly SessionListItem[] = [{ path: "/tmp/session.jsonl", title: "Session" }];

function hostRequests(deadlineMs?: number): {
  readonly requests: HostRequests;
  readonly intents: ConversationIntent[];
} {
  const intents: ConversationIntent[] = [];
  const requests = new HostRequests((intent) => {
    intents.push(intent);
  }, deadlineMs);

  return { requests, intents };
}

function requestIntent<K extends ConversationIntent["kind"]>(
  intents: readonly ConversationIntent[],
  kind: K,
): Extract<ConversationIntent, { kind: K }> {
  const intent = intents.find(
    (candidate): candidate is Extract<ConversationIntent, { kind: K }> => candidate.kind === kind,
  );
  if (!intent) {
    throw new Error(`missing ${kind} intent`);
  }

  return intent;
}

describe("HostRequests", () => {
  test("resolves concurrent mention catalogs by request id despite reverse delivery", async () => {
    const { requests, intents } = hostRequests();
    const first = requests.requestMentions();
    const second = requests.requestMentions();
    const requestIntents = intents.filter(
      (intent): intent is Extract<ConversationIntent, { kind: "requestMentions" }> =>
        intent.kind === "requestMentions",
    );

    requests.handleMessage({
      kind: "mentionResults",
      requestId: requestIntents[1]!.requestId,
      paths: ["newer.ts"],
      maxResults: 1,
    });
    requests.handleMessage({
      kind: "mentionResults",
      requestId: requestIntents[0]!.requestId,
      paths: ["older.ts", "also-old.ts"],
      maxResults: 2,
    });

    expect(await first.catalog).toEqual({ paths: ["older.ts", "also-old.ts"], maxResults: 2 });
    expect(await second.catalog).toEqual({ paths: ["newer.ts"], maxResults: 1 });
  });

  test("ignores a reply whose kind does not match its request", async () => {
    const { requests, intents } = hostRequests();
    const pending = requests.requestModels();
    const request = requestIntent(intents, "requestModels");
    let settled = false;
    void pending.then(() => {
      settled = true;
    });

    requests.handleMessage({
      kind: "sessionResults",
      requestId: request.requestId,
      sessions: SESSIONS,
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    requests.handleMessage({ kind: "modelResults", requestId: request.requestId, models: MODELS });
    expect(await pending).toEqual(MODELS);
  });

  test("ignores duplicate and late replies after the first reply settles", async () => {
    const { requests, intents } = hostRequests();
    const pending = requests.requestSessionStats();
    const request = requestIntent(intents, "requestSessionStats");

    requests.handleMessage({ kind: "sessionStats", requestId: request.requestId, stats: STATS });
    requests.handleMessage({
      kind: "sessionStats",
      requestId: request.requestId,
      stats: { ...STATS, totalMessages: 99 },
    });
    requests.handleMessage({ kind: "sessionStats", requestId: "late-request", stats: STATS });

    expect(await pending).toEqual(STATS);
  });

  test("extends an issue catalog with later pages until it is cancelled", async () => {
    const { requests, intents } = hostRequests();
    const updates: unknown[] = [];
    const request = requests.requestIssues((catalog) => updates.push(catalog));
    const { requestId } = requestIntent(intents, "requestIssues");
    const issue = (number: number) => ({
      number,
      title: "T",
      isPullRequest: false,
      isDraft: false,
    });

    requests.handleMessage({ kind: "issueResults", requestId, repo: "o/r", issues: [issue(2)] });
    requests.handleMessage({ kind: "issuePage", requestId, issues: [issue(1)] });
    request.cancel();
    requests.handleMessage({ kind: "issuePage", requestId, issues: [issue(0)] });

    expect(await request.catalog).toEqual({ repo: "o/r", issues: [issue(2)], warning: undefined });
    expect(updates).toEqual([{ repo: "o/r", issues: [issue(2), issue(1)], warning: undefined }]);
    expect(intents.at(-1)).toEqual({ kind: "cancelIssueRequest", requestId });
  });

  test("a reset after the first issue page stops the host scan", () => {
    const { requests, intents } = hostRequests();
    requests.requestIssues(() => {});
    const { requestId } = requestIntent(intents, "requestIssues");

    requests.handleMessage({ kind: "issueResults", requestId, repo: "o/r", issues: [] });
    requests.reset();
    requests.reset();

    expect(intents.filter((intent) => intent.kind === "cancelIssueRequest")).toEqual([
      { kind: "cancelIssueRequest", requestId },
    ]);
  });

  test("a host failure rejects only its pending request and ignores late replies", async () => {
    // Keep unrelated queries open while one request fails.
    const { requests, intents } = hostRequests();
    const models = requests.requestModels();
    const failed = models.catch((error: unknown) => error);
    const stats = requests.requestSessionStats();
    const modelRequest = requestIntent(intents, "requestModels");
    const statsRequest = requestIntent(intents, "requestSessionStats");

    // Deliver an unknown failure, a matching failure, and stale results.
    requests.handleMessage({ kind: "requestFailed", requestId: "unknown" });
    requests.handleMessage({ kind: "requestFailed", requestId: modelRequest.requestId });
    requests.handleMessage({
      kind: "modelResults",
      requestId: modelRequest.requestId,
      models: MODELS,
    });
    requests.handleMessage({
      kind: "sessionStats",
      requestId: statsRequest.requestId,
      stats: STATS,
    });
    requests.handleMessage({ kind: "requestFailed", requestId: statsRequest.requestId });

    // Failure cannot resolve with stale data or reject an unrelated request.
    expect(await failed).toBeInstanceOf(Error);
    expect(await stats).toEqual(STATS);
  });

  test("cancellation wins a mention reply race when host cancellation throws", async () => {
    const intents: ConversationIntent[] = [];
    const requests = new HostRequests((intent) => {
      intents.push(intent);
      if (intent.kind === "cancelMentionRequest") {
        throw new Error("channel closed");
      }
    });
    const pending = requests.requestMentions();
    const request = requestIntent(intents, "requestMentions");

    pending.cancel();
    pending.cancel();
    requests.handleMessage({
      kind: "mentionResults",
      requestId: request.requestId,
      paths: ["late.ts"],
      maxResults: 1,
    });

    await expect(pending.catalog).rejects.toHaveProperty("name", "AbortError");
    expect(intents.filter((intent) => intent.kind === "cancelMentionRequest")).toEqual([
      { kind: "cancelMentionRequest", requestId: request.requestId },
    ]);
  });

  test("reply wins a mention cancellation race without sending cancellation", async () => {
    const { requests, intents } = hostRequests();
    const pending = requests.requestMentions();
    const request = requestIntent(intents, "requestMentions");
    const catalog: MentionCatalog = { paths: ["answered.ts"], maxResults: 1 };

    requests.handleMessage({ kind: "mentionResults", requestId: request.requestId, ...catalog });
    pending.cancel();

    expect(await pending.catalog).toEqual(catalog);
    expect(intents.filter((intent) => intent.kind === "cancelMentionRequest")).toEqual([]);
  });

  test("times out locally and best-effort cancels an outstanding mention request", async () => {
    const { requests, intents } = hostRequests(1);
    const pending = requests.requestMentions();
    const request = requestIntent(intents, "requestMentions");

    await expect(pending.catalog).rejects.toHaveProperty("name", "TimeoutError");
    expect(intents).toContainEqual({ kind: "cancelMentionRequest", requestId: request.requestId });
  });

  test("a deletion waits for the user's decision past the deadline, until reset or its reply", async () => {
    // A query opened after the deletion times out, so the deletion's own deadline would have too.
    const { requests, intents } = hostRequests(1);
    const deletion = requests.deleteSession("/tmp/a.jsonl");
    const request = requestIntent(intents, "deleteSession");
    await expect(requests.requestModels()).rejects.toHaveProperty("name", "TimeoutError");

    // The late reply still reaches the deletion.
    requests.handleMessage({
      kind: "sessionResults",
      requestId: request.requestId,
      sessions: SESSIONS,
    });
    expect(await deletion).toEqual(SESSIONS);

    // A reset still ends a deletion that is waiting.
    const abandoned = requests.deleteSession("/tmp/b.jsonl");
    requests.reset();
    await expect(abandoned).rejects.toHaveProperty("name", "AbortError");
  });

  test("resolves path validation by request id and keeps the host's file subset", async () => {
    const { requests, intents } = hostRequests();
    const pending = requests.validateMentionPaths(["src/a.ts", "src"]);
    const request = requestIntent(intents, "validateMentionPaths");

    expect(request.paths).toEqual(["src/a.ts", "src"]);
    requests.handleMessage({
      kind: "mentionPathResults",
      requestId: "unrelated",
      paths: ["wrong.ts"],
    });
    requests.handleMessage({
      kind: "mentionPathResults",
      requestId: request.requestId,
      paths: ["src/a.ts"],
    });

    expect(await pending).toEqual(["src/a.ts"]);
  });

  test("path validation fails on a host failure, a timeout and a reset", async () => {
    const { requests, intents } = hostRequests(1);
    const failed = requests.validateMentionPaths(["a.ts"]);
    requests.handleMessage({
      kind: "requestFailed",
      requestId: requestIntent(intents, "validateMentionPaths").requestId,
    });
    await expect(failed).rejects.toThrow("Host request failed.");

    await expect(requests.validateMentionPaths(["b.ts"])).rejects.toHaveProperty(
      "name",
      "TimeoutError",
    );

    const reset = hostRequests().requests;
    const pending = reset.validateMentionPaths(["c.ts"]);
    reset.reset();
    await expect(pending).rejects.toHaveProperty("name", "AbortError");
  });

  test("reset rejects every pending query and permits a fresh request", async () => {
    const { requests, intents } = hostRequests();
    const mention = requests.requestMentions();
    const models = requests.requestModels();
    const stats = requests.requestSessionStats();
    const sessions = requests.requestSessions();

    // Observe every promise before the reset so none is ever unhandled.
    const settled = Promise.allSettled([mention.catalog, models, stats, sessions]);
    requests.reset();
    for (const result of await settled) {
      expect(result).toMatchObject({ status: "rejected", reason: { name: "AbortError" } });
    }
    expect(intents).toContainEqual({
      kind: "cancelMentionRequest",
      requestId: requestIntent(intents, "requestMentions").requestId,
    });

    const fresh = requests.requestSessions();
    const request = intents.at(-1);
    if (!request || request.kind !== "requestSessions") {
      throw new Error("missing fresh session request");
    }
    requests.handleMessage({
      kind: "sessionResults",
      requestId: request.requestId,
      sessions: SESSIONS,
    });

    expect(await fresh).toEqual(SESSIONS);
  });

  test("disposal rejects pending requests and ignores their late replies", async () => {
    const { requests, intents } = hostRequests();
    const pending = requests.requestSessions();
    const request = requestIntent(intents, "requestSessions");

    requests.dispose();
    requests.handleMessage({
      kind: "sessionResults",
      requestId: request.requestId,
      sessions: SESSIONS,
    });

    await expect(pending).rejects.toHaveProperty("name", "AbortError");
  });

  test("rejects a synchronous send failure without leaving later requests blocked", async () => {
    const failure = new Error("post failed");
    const intents: ConversationIntent[] = [];
    let sends = 0;
    const requests = new HostRequests((intent) => {
      sends++;
      if (sends === 1) {
        throw failure;
      }
      intents.push(intent);
    });

    const failed = requests.requestModels();
    await expect(failed).rejects.toBe(failure);

    const pending = requests.requestModels();
    const request = requestIntent(intents, "requestModels");
    requests.handleMessage({ kind: "modelResults", requestId: request.requestId, models: MODELS });

    expect(await pending).toEqual(MODELS);
  });
});
