// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { readySnapshot, settledSession } from "../../../../test/fixtures/host-state";
import type { BtwTopic, BtwTurn } from "../../../protocol/omp";
import type { ConversationIntent } from "../../../protocol/webview-messages";
import { HostStore } from "../../state/store";
import { SideQuestionPopover } from "./SideQuestionPopover";

// happy-dom globals are registered via the preloader (see Composer.test.tsx).

function turn(question: string, patch: Partial<BtwTurn> = {}): BtwTurn {
  return {
    question,
    answer: `answer to ${question}`,
    status: "complete",
    createdAt: 1,
    updatedAt: 2,
    ...patch,
  };
}

function topic(patch: Partial<BtwTopic> = {}): BtwTopic {
  return { ...turn("why is the sky blue?"), id: "t1", leafId: null, ...patch };
}

// Renders the popover over a store whose open topic is the given one.
function setup(value: BtwTopic) {
  const calls = { close: 0, sent: 0 };
  const sent: ConversationIntent[] = [];
  const store = new HostStore((intent) => sent.push(intent));
  store.handleMessage({
    kind: "snapshot",
    // A real session and a revision past zero, so the intent's scope is checked, not defaulted.
    state: readySnapshot({
      sessionState: settledSession(),
      conversationRevision: 7,
      btwTopics: [value],
      btwOpenTopicId: value.id,
    }),
  });
  const view = render(
    <SideQuestionPopover
      store={store}
      density="comfortable"
      onClose={() => {
        calls.close += 1;
      }}
      onSent={() => {
        calls.sent += 1;
      }}
    />,
  );

  return { calls, sent, store, view };
}

describe("SideQuestionPopover", () => {
  test("renders the question and the markdown answer through the transcript components", () => {
    // Open a topic whose answer is markdown.
    const { view } = setup(topic({ answer: "It is **Rayleigh** scattering." }));

    // The header names the question, and the answer is rendered by the transcript's markdown.
    expect(screen.getByRole("heading").textContent).toContain("why is the sky blue?");
    expect(
      view.container.querySelector('[data-role="user"] .omp-bubble-body')?.textContent?.trim(),
    ).toBe("why is the sky blue?");
    expect(view.container.querySelector('[data-role="assistant"] strong')?.textContent).toBe(
      "Rayleigh",
    );
  });

  test("shows an earlier turn's inject block as plain answer text, tags included", () => {
    // An earlier answer carries a steering block and mentions the tag in code.
    const { view } = setup(
      topic({
        answer:
          "Do this:\n\n<inject>run the **tests**</inject>\n\nTag: `<inject>`\n\n<inject/>\nThen *check*.",
        followUps: [turn("and then?")],
      }),
    );

    // The tags and the text between them are on screen, with no stray escape, and nothing is swallowed.
    expect(view.container.querySelector(".omp-side-question-inject")).toBeNull();
    const answer = view.container.querySelector('[data-role="assistant"]');
    expect(answer?.querySelector("inject")).toBeNull();
    expect(answer?.textContent).toContain("<inject>run the tests</inject>");
    expect(answer?.textContent).toContain("<inject/>\nThen check.");
    expect(answer?.querySelector("em")?.textContent).toBe("check");
    expect(answer?.textContent).not.toContain("\\");
    expect(answer?.querySelector("code")?.textContent).toBe("<inject>");
  });

  test("the latest finished answer offers its steering prompt, and Send prompts the agent", () => {
    // The latest answer drafted a steering prompt.
    const { view, sent, calls } = setup(
      topic({ answer: "Do this:\n\n<inject>\n  run the tests\n</inject>\n\nThen check." }),
    );

    // The block leaves the answer text and shows as a card with the trimmed prompt.
    const answer = view.container.querySelector('[data-role="assistant"]');
    expect(answer?.textContent).not.toContain("run the tests");
    expect(answer?.textContent).toContain("Then check.");
    expect(view.container.querySelector(".omp-side-question-inject-text")?.textContent).toBe(
      "run the tests",
    );

    // Send posts only the host intent, which closes the topic once accepted, and returns focus.
    fireEvent.click(screen.getByRole("button", { name: "Send to agent" }));
    expect(sent).toEqual([
      {
        kind: "sendBtwPrompt",
        recordId: "t1",
        turn: 0,
        sessionId: "session-1",
        revision: 7,
      },
    ]);
    expect(calls.close).toBe(0);
    expect(calls.sent).toBe(1);
  });

  test("an empty steering block offers the latest question itself", () => {
    // The follow-up was an instruction, so its answer passes it on word for word.
    const { view } = setup(
      topic({ followUps: [turn("Use tabs, not spaces", { answer: "On it.\n\n<inject/>" })] }),
    );

    // The card shows that follow-up, not the opening question, and it can be sent.
    expect(view.container.querySelector(".omp-side-question-inject-text")?.textContent).toBe(
      "Use tabs, not spaces",
    );
    expect(screen.getByRole("button", { name: "Send to agent" })).toBeTruthy();
  });

  test("a steering prompt that is a slash command shows but cannot be sent", () => {
    // The drafted prompt would run as an omp command, such as deleting the session.
    const { view, sent } = setup(topic({ answer: "<inject>/session delete</inject>" }));

    // The card shows the text, with no way to send it.
    expect(view.container.querySelector(".omp-side-question-inject-text")?.textContent).toBe(
      "/session delete",
    );
    expect(screen.queryByRole("button", { name: "Send to agent" })).toBeNull();
    expect(sent).toEqual([]);
  });

  test("a running answer offers no steering prompt yet", () => {
    // The block is closed, but the answer still streams.
    setup(topic({ status: "running", answer: "<inject>run the tests</inject>" }));

    expect(screen.queryByRole("button", { name: "Send to agent" })).toBeNull();
  });

  test("lays each turn out as a transcript turn, with one trailing activity row while running", () => {
    // A finished opening turn followed by a running follow-up.
    const { view } = setup(
      topic({ followUps: [turn("and at sunset?", { status: "running", answer: "Be" })] }),
    );

    // Each turn is an .omp-turn: the question first, then its answer inside the turn flow.
    const content = view.container.querySelector(
      ".omp-transcript.omp-density-comfortable > .omp-transcript-content",
    );
    const turns = content?.querySelectorAll(":scope > .omp-turn") ?? [];
    expect(turns).toHaveLength(2);
    for (const element of turns) {
      expect(element.querySelector(':scope > [data-role="user"]')).not.toBeNull();
      expect(
        element.querySelector(':scope > .omp-turn-flow > [data-role="assistant"]'),
      ).not.toBeNull();
    }
    expect(view.container.querySelector('[data-omp-card-state="running"]')).not.toBeNull();

    // The activity row follows the content once, as in the main transcript, which reserves its gap.
    expect(content?.hasAttribute("data-activity")).toBe(true);
    expect(view.container.querySelectorAll(".omp-activity")).toHaveLength(1);
    expect(content?.nextElementSibling?.classList.contains("omp-activity")).toBe(true);

    // A topic with nothing running shows none.
    view.unmount();
    const idle = setup(topic({ followUps: [turn("and at sunset?")] }));
    expect(idle.view.container.querySelector(".omp-activity")).toBeNull();
    expect(idle.view.container.querySelector("[data-activity]")).toBeNull();
  });

  test("a new answer is typed out even when it arrives whole, one already there is not", async () => {
    // Open a topic that waits for its follow-up; the first answer shows at once.
    const asked = turn("and at sunset?", { status: "running", answer: "" });
    const { view, store } = setup(topic({ followUps: [asked] }));
    const texts = () =>
      [...view.container.querySelectorAll('[data-role="assistant"] .omp-message-body')].map(
        (body) => body.textContent,
      );
    expect(texts()[0]).toContain("answer to why is the sky blue?");

    // The whole answer comes with the end of its turn, and is written to its end.
    const answer = "Light crosses more air, so only red is left.";
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "btwTopic",
          value: topic({ followUps: [{ ...asked, status: "complete", answer }] }),
        },
      }),
    );

    // It is not shown whole at once, but is typed to its end.
    expect(texts()[1]).not.toContain(answer);
    await waitFor(() => expect(texts()[1]).toContain(answer), { timeout: 3000 });
  });

  test("a failed turn shows its error text", () => {
    // The latest turn failed with a reason.
    const { view } = setup(
      topic({ followUps: [turn("again", { status: "error", error: "rate limited" })] }),
    );

    // The transcript's error line shows the reason.
    const error = view.container.querySelector('[data-omp-card-state="error"]');
    expect(error?.textContent).toBe("rate limited");
  });

  test("cancelled and interrupted turns show a status line", () => {
    // A cancelled opening turn, then an interrupted follow-up.
    const { view } = setup(
      topic({ status: "cancelled", followUps: [turn("more", { status: "interrupted" })] }),
    );

    // Each turn names how it ended, as the last operation of its turn flow.
    expect(view.container.textContent).toContain("Cancelled");
    expect(view.container.textContent).toContain("Interrupted");
    const flows = view.container.querySelectorAll(".omp-turn-flow");
    expect(flows[0]?.lastElementChild?.textContent).toBe("Cancelled");
    expect(flows[1]?.lastElementChild?.textContent).toBe("Interrupted");
  });

  test("Stop shows only while running and stops the open topic", () => {
    // A finished topic has no Stop.
    const done = setup(topic());
    expect(screen.queryByRole("button", { name: "Stop the side question" })).toBeNull();
    done.view.unmount();

    // A running topic has one, and it stops the answer.
    const running = setup(topic({ status: "running" }));
    const stop = screen.getByRole("button", { name: "Stop the side question" });
    fireEvent.click(stop);
    expect(running.sent).toEqual([{ kind: "btwCancel", recordId: "t1" }]);
    expect(running.calls.close).toBe(0);
  });

  test("the thread follows new text only while the reader is at its bottom", () => {
    // A running answer streams into a thread taller than its viewport.
    const { view, store } = setup(topic({ status: "running", answer: "a" }));
    const thread = view.container.querySelector(".omp-side-question-thread") as HTMLElement;
    const state = { top: 0 };
    Object.defineProperty(thread, "scrollHeight", { configurable: true, get: () => 1000 });
    Object.defineProperty(thread, "clientHeight", { configurable: true, get: () => 100 });
    Object.defineProperty(thread, "scrollTop", {
      configurable: true,
      get: () => state.top,
      set: (value: number) => {
        state.top = value;
      },
    });
    const stream = (answer: string) =>
      act(() =>
        store.handleMessage({
          kind: "delta",
          delta: { kind: "btwTopic", value: topic({ status: "running", answer }) },
        }),
      );

    // At the bottom, more text is followed.
    stream("ab");
    expect(state.top).toBe(1000);

    // Scrolled up, the next text leaves the reader where they are.
    state.top = 300;
    fireEvent.scroll(thread);
    stream("abc");
    expect(state.top).toBe(300);

    // Back at the bottom, the thread follows again.
    state.top = 900;
    fireEvent.scroll(thread);
    stream("abcd");
    expect(state.top).toBe(1000);
  });

  test("the close button calls onClose and the popover takes no focus", () => {
    // Focus sits in an outside control while the popover opens.
    const outside = document.createElement("textarea");
    document.body.append(outside);
    outside.focus();
    const { calls } = setup(topic({ status: "running" }));

    // Focus stays where it was, and × closes.
    expect(document.activeElement).toBe(outside);
    fireEvent.click(screen.getByRole("button", { name: "Close side question" }));
    expect(calls.close).toBe(1);
    outside.remove();
  });

  test("an outside press does not close it", () => {
    // Open the popover, then press somewhere else.
    const { calls } = setup(topic());
    fireEvent.pointerDown(document.body);

    // The composer owns dismissal, so nothing closes here.
    expect(calls.close).toBe(0);
  });
});
