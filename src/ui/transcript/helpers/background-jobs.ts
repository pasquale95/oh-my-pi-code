// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { isRecord } from "../../../protocol/json";
import type { ToolResultMessage } from "../../../protocol/omp";
import { toText } from "./tool-text";

/** A background job as a wait reports it. */
export interface WaitedJob {
  readonly id: string;
  // What the job is for, or its command when the agent did not say.
  readonly name: string;
  readonly status: "running" | "completed" | "failed" | "aborted" | "unavailable";
}

/** What a wait tells about the work it waited for. */
export interface WaitReport {
  // Ids of the jobs it waited for, empty while omp has not said or when there are none.
  readonly jobs: readonly string[];
  // Whether it told the agent nothing new, so another step can stand for it.
  readonly isOpen: boolean;
}

// omp documents none of what is read here: `details.async` on a call that started a job, and
// `details.jobs`, `hasNewOutput`, `cancelled`, `interrupted`, `expired` and the text
// "Nothing to wait for" on a wait. A wait counts as open by the rule omp's own terminal uses.

/**
 * Reads the details omp attaches to a result or a live update.
 *
 * @param result the tool result or partial result
 * @returns the details, or an empty record when there are none
 */
function detailsOf(result: unknown): Record<string, unknown> {
  return isRecord(result) && isRecord(result.details) ? result.details : {};
}

/**
 * Lists the background jobs a call started.
 *
 * @param result the call's result
 * @returns the job ids, or undefined when the call started none
 */
export function startedJobs(result: unknown): readonly string[] | undefined {
  const job = detailsOf(result).async;
  if (!isRecord(job)) {
    return undefined;
  }
  const ids = Array.isArray(job.jobIds) ? job.jobIds : [job.jobId];
  const known = ids.filter((id) => typeof id === "string");

  return known.length > 0 ? known : undefined;
}

/**
 * Tells whether a call returned while the background job it started still runs.
 *
 * @param result the call's result
 * @returns true until the job's last frame replaces the result
 */
export function isJobRunning(result: unknown): boolean {
  const job = detailsOf(result).async;

  return isRecord(job) && job.state === "running";
}

/**
 * Tells whether a call's background job was cut off, so nobody knows how it ended.
 *
 * @param result the call's result
 * @returns true when the omp process that ran the job is gone
 */
export function isJobLost(result: unknown): boolean {
  const job = detailsOf(result).async;

  return isRecord(job) && job.state === "lost";
}

/**
 * Lists the jobs a wait reports, in omp's order.
 *
 * @param result the wait's result, or its latest update while it runs
 * @returns the jobs, empty when the wait names none
 */
export function waitedJobs(result: unknown): WaitedJob[] {
  const { jobs } = detailsOf(result);

  return (Array.isArray(jobs) ? jobs : []).flatMap((job): WaitedJob[] => {
    if (!isRecord(job) || typeof job.id !== "string") {
      return [];
    }
    const name = [job.intent, job.label].find((text) => typeof text === "string" && text.trim());
    const { status } = job;

    return [
      {
        id: job.id,
        name: typeof name === "string" ? name : job.id,
        status:
          status === "running" || status === "completed" || status === "failed"
            ? status
            : status === "cancelled"
              ? "aborted"
              : "unavailable",
      },
    ];
  });
}

/**
 * Reads what a wait tells, for the steps around it.
 *
 * @param result the wait's result, absent while it runs
 * @param update the latest update of a running wait
 * @returns the report, or undefined for a failed wait, which must stay in sight
 */
export function waitReport(
  result: ToolResultMessage | undefined,
  update: unknown,
): WaitReport | undefined {
  if (result?.isError) {
    return undefined;
  }
  const jobs = waitedJobs(result ?? update);
  const ids = jobs.map((job) => job.id);
  if (!result) {
    return { jobs: ids, isOpen: true };
  }

  // A message cut it short, its time ran out, its jobs all still run, or there was nothing to wait for.
  const details = detailsOf(result);
  const isIdle =
    jobs.length > 0
      ? jobs.every((job) => job.status === "running") &&
        !details.hasNewOutput &&
        !(Array.isArray(details.cancelled) && details.cancelled.length > 0)
      : !!toText(result.content)?.startsWith("Nothing to wait for");

  return {
    jobs: ids,
    isOpen: details.interrupted === true || details.expired === true || isIdle,
  };
}
