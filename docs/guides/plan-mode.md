# Plan mode

In plan mode the agent explores the code and writes a plan before it changes anything. This guide shows how to turn plan mode on and how to review the plan.

## Table of contents <!-- omit in toc -->

- [Turn plan mode on](#turn-plan-mode-on)
- [Review the plan](#review-the-plan)

## Turn plan mode on

<!-- RECORDING: plan-mode.mp4 | turn on Plan in the modes control, ask for a change, open the plan from the approval and approve it -->

You can start plan mode in two ways:

- Turn on **Plan** in the modes control in the dock, then send your request.
- Type `/plan` followed by the task. omp turns plan mode on and starts planning that task.

Plan mode is an omp setting (`plan.enabled`). When omp cannot plan in the session, for example because the setting is off, it says why and the switch stays off.

## Review the plan

When the plan is ready, the agent asks you to approve it. The approval shows the start of the plan.

| You click | What happens |
| --- | --- |
| **Open plan** | The plan file opens in the editor. Edit it if you want: the agent follows the file as it is when you approve. |
| **Approve and execute** | Plan mode ends and the agent starts working on the plan. The **Plan** switch turns off. |
| **Refine plan** | Plan mode stays on and the agent keeps working on the plan. Send a message to say what to change. |

```mermaid
flowchart LR
    P[Plan mode on] --> W[Agent writes the plan]
    W --> A{Approval}
    A -->|Refine plan| W
    A -->|Approve and execute| E[Agent edits the code]
```
