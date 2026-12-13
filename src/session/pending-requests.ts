// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  blockText,
  cardQuestion,
  cardTitle,
  choiceValue,
  fieldQuestions,
  type HtmlFormValue,
  textValue,
} from "@oh-my-pi/pi-coding-agent/tools/html-form/data";
import {
  type ChoiceOption,
  type HtmlForm,
  parseHtmlForm,
  spansText,
  type SwipeCard,
} from "@oh-my-pi/pi-coding-agent/tools/html-form/parse";
import * as l10n from "@vscode/l10n";
import type {
  HostDelta,
  PendingApproval,
  PendingForm,
  PendingFormField,
  PendingGenericRequest,
} from "../protocol/host-state";
import { isRecord } from "../protocol/json";
import type { FormBlock, RpcExtensionUIResponse } from "../protocol/omp";
import type { ConversationIntent } from "../protocol/webview-messages";
import { ApprovalRouter, type SelectUiRequest } from "./approval-router";

/** A form block the webview may render: no fields, no raw SVG. */
type FormContextBlock = PendingFormField["context"][number];

/**
 * Holds every unanswered request that belongs to the active CLI session.
 *
 * Each request is tracked by its wire id and answered in the shape its method
 * expects: approvals forward the user's literal choice, confirms send a
 * boolean, and forms send the checked form data.
 */
export class PendingRequests {
  #approvals = new Map<string, PendingApproval>();
  #ask: PendingForm | undefined;
  // Whether the held form is a `<booldeck>`, whose card answers omp takes as booleans.
  #deck = false;
  #generic = new Map<string, PendingGenericRequest>();
  // Number of stops in flight; an approval arriving meanwhile is cancelled on arrival.
  #stopping = 0;

  /**
   * Creates a session-scoped request owner.
   *
   * @param approvals correlates approval cards to active tools
   * @param activeTools supplies the current active tool calls
   * @param sendResponse answers a CLI request
   * @param emit publishes request-state deltas
   * @param warn records invalid or stale webview answers
   */
  constructor(
    private readonly approvals: ApprovalRouter,
    private readonly activeTools: () => Parameters<ApprovalRouter["attach"]>[1],
    private readonly sendResponse: (response: RpcExtensionUIResponse) => void,
    private readonly emit: (delta: HostDelta) => void,
    private readonly warn: (message: string) => void,
  ) {}

  /**
   * Returns every request needed to rebuild webview state.
   *
   * @returns pending request snapshots
   */
  snapshot(): {
    approvals: readonly PendingApproval[];
    ask: PendingForm | undefined;
    generic: readonly PendingGenericRequest[];
  } {
    return {
      approvals: Array.from(this.#approvals.values()),
      ask: this.#ask,
      generic: Array.from(this.#generic.values()),
    };
  }

  /**
   * Correlates and tracks an approval-shaped select request. Never a
   * decision — see approval-router.ts.
   *
   * @param request the approval-shaped select request frame
   */
  addApproval(request: SelectUiRequest): void {
    // While a stop waits for the CLI to go idle, a late approval would block that wait.
    if (this.#stopping > 0) {
      this.sendResponse({ type: "extension_ui_response", id: request.id, cancelled: true });
      return;
    }
    // Tool calls held by other open approvals cannot own this one.
    const claimed = new Set<string>();
    for (const approval of this.#approvals.values()) {
      if (approval.toolCallId !== undefined) {
        claimed.add(approval.toolCallId);
      }
    }
    const attachment = this.approvals.attach(request, this.activeTools(), claimed);
    this.#approvals.set(request.id, {
      requestId: request.id,
      title: request.title,
      options: request.options,
      toolCallId: attachment.toolCallId,
      toolName: attachment.toolName,
    });
    this.#emitApprovals();
  }

  /**
   * Tracks an unclaimed UI request for the generic modal and emits the updated
   * list.
   *
   * @param request the request frame shaped for the generic modal
   */
  addGeneric(request: PendingGenericRequest): void {
    this.#generic.set(request.requestId, request);
    this.#emitGeneric();
  }

  /**
   * Removes a request the CLI cancelled remotely.
   *
   * @param requestId the cancelled request id
   */
  cancel(requestId: string): void {
    if (this.#ask?.requestId === requestId) {
      this.clearAsk();
    }
    if (this.#generic.delete(requestId)) {
      this.#emitGeneric();
    }
    if (this.#approvals.delete(requestId)) {
      this.#emitApprovals();
    }
  }

  /**
   * Answers a pending approval with one of its own options. An unknown id or
   * an option the request never offered is dropped, so a repeated or forged
   * answer sends nothing.
   *
   * @param requestId the approval request id
   * @param value the selected option label
   */
  answerApproval(requestId: string, value: string): void {
    // Accept only a pending request and one of its offered options.
    const approval = this.#approvals.get(requestId);
    if (!approval || !approval.options.includes(value)) {
      this.warn("answerApproval has no matching pending approval or option; dropped");
      return;
    }

    // Retire the request before replying, so a second answer finds nothing.
    this.#approvals.delete(requestId);
    this.#emitApprovals();
    this.sendResponse({ type: "extension_ui_response", id: requestId, value });
  }

  /**
   * Dismisses one pending approval without picking an option. An unknown id
   * sends nothing, so a repeated dismissal is harmless.
   *
   * @param requestId the approval request id
   */
  cancelApproval(requestId: string): void {
    // Retire the request before replying, so a second answer finds nothing.
    if (!this.#approvals.delete(requestId)) {
      return;
    }
    this.#emitApprovals();
    this.sendResponse({ type: "extension_ui_response", id: requestId, cancelled: true });
  }

  /** Cancels every open approval; omp treats a cancelled approval as a denial. */
  cancelApprovals(): void {
    if (this.#approvals.size === 0) {
      return;
    }
    for (const requestId of this.#approvals.keys()) {
      this.sendResponse({ type: "extension_ui_response", id: requestId, cancelled: true });
    }
    this.#approvals.clear();
    this.#emitApprovals();
  }

  /**
   * Cancels the open approvals and every approval that arrives until the stop
   * finishes. omp's approval prompt has no abort signal, so one that arrives
   * after the stop began would keep the stopped turn from going idle.
   *
   * @param stop sends the stop to the CLI and resolves when it has settled
   * @returns resolves when the stop has settled
   */
  async cancelApprovalsDuring(stop: () => Promise<void>): Promise<void> {
    this.cancelApprovals();
    this.#stopping += 1;
    try {
      await stop();
    } finally {
      this.#stopping -= 1;
    }
  }

  /**
   * Answers or cancels a generic-modal request, replying in the shape its method expects.
   *
   * @param intent the answer intent from the webview
   */
  answerGeneric(intent: Extract<ConversationIntent, { kind: "answerGenericRequest" }>): void {
    // Retire only an existing request before sending its matching response shape.
    const request = this.#generic.get(intent.requestId);
    if (!request) {
      return;
    }
    this.#generic.delete(intent.requestId);
    this.#emitGeneric();

    // Cancelled requests answer with the cancelled flag; the rest use their method's shape.
    if (intent.cancelled) {
      this.sendResponse({ type: "extension_ui_response", id: intent.requestId, cancelled: true });
      return;
    }

    // Confirm requests use their own boolean response field.
    if (request.method === "confirm") {
      this.sendResponse({
        type: "extension_ui_response",
        id: intent.requestId,
        confirmed: intent.confirmed ?? false,
      });
      return;
    }
    this.sendResponse({
      type: "extension_ui_response",
      id: intent.requestId,
      value: intent.value ?? "",
    });
  }

  /** Cancels the held batch when the host abandons its session or dialog. */
  cancelAsk(): void {
    const pending = this.#ask;
    this.clearAsk();
    if (pending) {
      this.sendResponse({ type: "extension_ui_response", id: pending.requestId, cancelled: true });
    }
  }

  /** Clears host authority before notifying listeners, preventing duplicate replies. */
  clearAsk(): void {
    if (this.#ask) {
      this.#ask = undefined;
      this.#emitAsk();
    }
  }

  /** Cancels every unanswered request before leaving its CLI session. */
  leaveSession(): void {
    this.cancelAsk();
    this.cancelApprovals();
    for (const requestId of this.#generic.keys()) {
      this.sendResponse({ type: "extension_ui_response", id: requestId, cancelled: true });
    }
    this.#generic.clear();
    this.#emitGeneric();
  }

  /** Discards every request after the CLI can no longer receive a reply. */
  discard(): void {
    this.clearAsk();
    this.#approvals.clear();
    this.#emitApprovals();
    this.#generic.clear();
    this.#emitGeneric();
  }

  /**
   * Pushes the current pending-approval list to the webview.
   */
  #emitApprovals(): void {
    this.emit({ kind: "pendingApprovals", value: Array.from(this.#approvals.values()) });
  }

  /**
   * Pushes the current ask-card state (or its absence) to the webview.
   */
  #emitAsk(): void {
    this.emit({ kind: "pendingAsk", value: this.#ask });
  }

  /**
   * Pushes the current generic-request list to the webview.
   */
  #emitGeneric(): void {
    this.emit({ kind: "pendingGenericRequests", value: Array.from(this.#generic.values()) });
  }

  /**
   * Parses and stores an HTML form request, or answers it at once when it has
   * nothing to ask or cannot be read.
   *
   * @param request the raw CLI form request
   */
  openForm(request: { id: string; html: string; timeout?: number }): void {
    // A replayed frame for the held card changes nothing.
    if (this.#ask?.requestId === request.id) {
      return;
    }

    // Anchor the display countdown at receipt; only the CLI enforces the timeout.
    const { timeout } = request;
    const deadlineMs =
      typeof timeout === "number" && Number.isFinite(timeout) && timeout >= 0
        ? performance.now() + timeout
        : undefined;

    // An unreadable form cannot be answered; cancel it rather than leave omp waiting.
    // A deck holds only cards, so its cards are the questions and its text is one shared intro.
    let fields: PendingFormField[];
    let intro: PendingFormField["context"] = [];
    let deck: boolean;
    try {
      const form = parseHtmlForm(request.html);
      deck = form.cards.length > 0;
      fields = deck ? cardFields(form) : formFields(form);
      intro = deck ? deckIntro(form) : [];
    } catch {
      this.warn("Invalid form request; cancelled");
      this.sendResponse({ type: "extension_ui_response", id: request.id, cancelled: true });
      return;
    }

    // A form without answerable fields is submitted empty.
    if (fields.length === 0) {
      this.sendResponse({ type: "extension_ui_response", id: request.id, data: {} });
      return;
    }

    // Cancel the superseded request before publishing the new one.
    this.cancelAsk();
    this.#deck = deck;
    this.#ask = {
      requestId: request.id,
      fields,
      ...(intro.length ? { intro } : {}),
      ...(deadlineMs === undefined ? {} : { deadlineMs }),
    };
    this.#emitAsk();
  }

  /**
   * Checks the webview's form answers against the pending form. Invalid ones
   * republish the form with per-field errors and send nothing; valid ones are
   * sent once as form data.
   *
   * @param intent the webview answer intent
   */
  answerForm(intent: Extract<ConversationIntent, { kind: "answerForm" }>): void {
    // Reject stale replies without consuming the current dialog.
    const pending = this.#ask;
    if (!pending || pending.requestId !== intent.requestId) {
      this.warn("answerForm has no matching pending request; dropped");
      return;
    }

    // Cancel only an explicit cancellation with no answers.
    if ("cancelled" in intent) {
      this.cancelAsk();
      return;
    }

    // An answer the card could not have produced is marked on its field, so the user can retry.
    const parsed = formValues(pending.fields, intent.answers);
    if ("invalid" in parsed) {
      this.warn("answerForm carries an answer the form cannot take");
    }
    const { values, answered } = "invalid" in parsed ? { values: [], answered: [] } : parsed;

    // The data must be one omp accepts, and each name may carry only one answer. Field rules
    // (required, pattern, ranges) are hints omp does not enforce.
    const errors = pending.fields.map((_entry, index) =>
      "invalid" in parsed
        ? index === parsed.invalid
          ? l10n.t("This answer cannot be sent. Change it and try again.")
          : undefined
        : dataError(pending.fields, values, answered, index),
    );

    // Invalid answers keep the form open with the reasons shown on their fields.
    if (errors.some((error) => error !== undefined)) {
      this.#ask = {
        ...pending,
        fields: pending.fields.map(({ error: _fixed, ...field }, index) =>
          errors[index] === undefined ? field : { ...field, error: errors[index] },
        ),
      };
      this.#emitAsk();
      return;
    }

    // Same-name answered fields agree by now. A name shared by several fields takes the answer of
    // the field the user answered and sends nothing when none is answered; a name of its own keeps its value.
    const data: Record<string, HtmlFormValue | boolean> = Object.create(null);
    for (const [index, { field }] of pending.fields.entries()) {
      const value = values[index];
      const shared = pending.fields.filter((entry) => entry.field.name === field.name).length > 1;
      if (value !== undefined && (answered[index] || !shared)) {
        // A card's picked side is sent as the boolean omp expects.
        data[field.name] = this.#deck ? value === "true" : value;
      }
    }
    this.clearAsk();
    this.sendResponse({ type: "extension_ui_response", id: pending.requestId, data });
  }
}

/**
 * Finds why one field's value would make the submitted data invalid as a whole.
 * omp rejects repeated values in a group and reads an Other text equal to a
 * disabled option's value as that disabled option. The extension also keeps a
 * name to one answer, because omp's data holds one value per name; fields the
 * user left unanswered never conflict.
 *
 * @param fields the published fields
 * @param values one value per field, in order
 * @param answered whether the user answered each field, in order
 * @param index the field to check
 * @returns the reason, or undefined when the value fits the data
 */
function dataError(
  fields: readonly PendingFormField[],
  values: readonly (HtmlFormValue | undefined)[],
  answered: readonly boolean[],
  index: number,
): string | undefined {
  // Options sharing a value would submit it twice.
  const value = values[index];
  if (Array.isArray(value) && new Set(value).size !== value.length) {
    return l10n.t("Two of the picked options mean the same answer; pick only one of them.");
  }

  // omp matches submitted text to option values first, so an Other text that names only a disabled option is rejected.
  const { field } = fields[index]!;
  if (field.kind === "choice" && value !== undefined) {
    const blocked = (Array.isArray(value) ? value : [String(value)]).find(
      (entry) =>
        field.options.some((option) => option.value === entry) &&
        !field.options.some((option) => !option.disabled && option.value === entry),
    );
    if (blocked !== undefined) {
      return l10n.t('"{0}" is an option that cannot be picked; write a different answer.', blocked);
    }
  }

  // An answered field must not disagree with an earlier answered field of the same name.
  const { name } = field;
  const earlier = fields.findIndex(
    (entry, at) => at < index && entry.field.name === name && answered[at],
  );
  return answered[index] &&
    earlier >= 0 &&
    JSON.stringify(values[earlier]) !== JSON.stringify(value)
    ? l10n.t("This answer conflicts with question {0}, which shares its name.", earlier + 1)
    : undefined;
}

/**
 * Reduces one parsed form block to what the webview may render: SVG and
 * non-`data:` images never reach it as such, and empty text is dropped.
 *
 * @param block the parsed block
 * @returns the renderable block, or undefined when nothing is left to show
 */
function contextBlock(block: FormBlock): FormContextBlock | undefined {
  // Fields are tabs of their own, not context.
  if (block.kind === "field") {
    return undefined;
  }

  // Inline SVG becomes an inert image the webview shows through its data: CSP.
  if (block.kind === "svg") {
    return {
      kind: "image",
      src: `data:image/svg+xml;base64,${Buffer.from(block.markup).toString("base64")}`,
      alt: block.alt,
    };
  }

  // Only embedded images load; any other source degrades to its alt text.
  if (block.kind === "image") {
    if (block.src.startsWith("data:image/")) {
      return block;
    }
    return block.alt.trim()
      ? { kind: "text", spans: [{ text: block.alt }], heading: false }
      : undefined;
  }
  return blockText(block)?.trim() ? block : undefined;
}

/**
 * Builds the question tabs of a form: every named field with the context
 * blocks the form shows between the previous field and it, mirroring how the
 * terminal dialog and omp's per-field prompts attribute surrounding text.
 *
 * @param form the parsed form
 * @returns answerable fields in form order
 */
function formFields(form: HtmlForm): PendingFormField[] {
  const questions = fieldQuestions(form);
  const fields: PendingFormField[] = [];
  // Context is collected until the next field claims it; the last field takes the remainder.
  let pending: FormContextBlock[] = [];
  let last: FormContextBlock[] | undefined;
  for (const section of form.sections) {
    // A fieldset legend introduces the fields below it.
    if (spansText(section.title).trim()) {
      pending.push({ kind: "text", spans: section.title, heading: true });
    }

    // Text between a group's own options stays with that group unless a named field sits among them.
    let owner: FormContextBlock[] | undefined;
    let ownerEnd = 0;
    for (const [index, block] of section.blocks.entries()) {
      if (block.kind === "field") {
        if (!block.field.name) {
          continue;
        }
        const question = questions.get(block.field) ?? block.field.name;
        const own = pending.filter(
          (item) =>
            !(
              item.kind === "text" && spansText(item.spans).replace(/\s+/g, " ").trim() === question
            ),
        );
        fields.push({ question, context: own, field: block.field });
        pending = [];
        last = own;
        owner = own;
        const end = block.optionsEnd ?? 0;
        const intervening = section.blocks.some(
          (later, at) => at > index && at < end && later.kind === "field" && later.field.name,
        );
        ownerEnd = intervening ? 0 : end;
        continue;
      }
      const shown = contextBlock(block);
      if (!shown) {
        continue;
      }
      if (owner && index < ownerEnd) {
        owner.push(shown);
      } else {
        pending.push(shown);
      }
    }
  }
  last?.push(...pending);

  return fields;
}

/**
 * Collects the text around a deck: section titles and blocks outside the
 * cards. It is published once for the whole form and stays above every card,
 * so its instructions hold while the user moves through the cards.
 *
 * @param form the parsed form, holding a deck
 * @returns the renderable intro blocks
 */
function deckIntro(form: HtmlForm): PendingFormField["context"] {
  return form.sections.flatMap((section) => [
    ...(spansText(section.title).trim()
      ? [{ kind: "text" as const, spans: section.title, heading: true }]
      : []),
    ...section.blocks.flatMap((block) => contextBlock(block) ?? []),
  ]);
}

/**
 * Builds one yes/no question per named `<booldeck>` card. Each card becomes a
 * radio group of its two sides, marked required so an untouched card reads as
 * unanswered; the CLI treats required as a hint, so a card left unpicked is
 * still sent as skipped. The card's own blocks follow its question.
 *
 * @param form the parsed form, holding a deck
 * @returns one field per named card, in deck order
 */
function cardFields(form: HtmlForm): PendingFormField[] {
  // The card's title is its question; its other blocks are its details.
  return form.cards
    .filter((card) => card.name)
    .map((card) => {
      const title = cardTitle(card);
      const own = card.blocks.flatMap((block, at) =>
        at === title ? [] : (contextBlock(block) ?? []),
      );
      return {
        question: cardQuestion(card),
        context: [],
        ...(own.length ? { details: own } : {}),
        field: {
          kind: "choice",
          name: card.name,
          multi: false,
          select: false,
          other: false,
          label: [],
          options: [cardSide("true", card.yes), cardSide("false", card.no)],
          required: true,
        },
      };
    });
}

/**
 * Builds one side of a card as a radio option.
 *
 * @param value the side's submitted value, mapped back to a boolean on submit
 * @param label the side's label, such as the deck's `yes` text
 * @returns the option
 */
function cardSide(value: "true" | "false", label: SwipeCard["yes"]): ChoiceOption {
  return { value, label: [{ text: label }], checked: false, disabled: false };
}

/**
 * Turns the webview's raw answers into the value each field contributes and
 * whether the user answered it, rejecting any answer that could not come from
 * the card the host published.
 *
 * @param fields the published fields
 * @param answers the untrusted answers from the webview
 * @returns one value per field (undefined when it contributes nothing) and one answered flag per field, or the index of the first answer the field cannot take
 */
function formValues(
  fields: readonly PendingFormField[],
  answers: unknown,
): { values: (HtmlFormValue | undefined)[]; answered: boolean[] } | { invalid: number } {
  // Every field needs exactly one answer.
  if (!Array.isArray(answers) || answers.length !== fields.length) {
    return { invalid: 0 };
  }

  const values: (HtmlFormValue | undefined)[] = [];
  const answered: boolean[] = [];
  for (const [index, { field }] of fields.entries()) {
    const answer: unknown = answers[index];
    if (!isRecord(answer)) {
      return { invalid: index };
    }

    // Text answers carry one string; blank text is no answer.
    if (field.kind === "text") {
      if (answer.kind !== "text" || typeof answer.text !== "string") {
        return { invalid: index };
      }
      values.push(textValue(field, answer.text));
      answered.push(answer.text.trim() !== "");
      continue;
    }

    // Choice answers pick distinct, enabled options; only multi fields may pick several.
    const { checked, other } = answer;
    if (
      answer.kind !== "choice" ||
      !Array.isArray(checked) ||
      (other !== undefined && typeof other !== "string")
    ) {
      return { invalid: index };
    }
    const picked = new Set<number>();
    for (const option of checked) {
      if (
        !Number.isInteger(option) ||
        !field.options[option as number] ||
        field.options[option as number]!.disabled
      ) {
        return { invalid: index };
      }
      picked.add(option as number);
    }
    if (!field.multi && picked.size > 1) {
      return { invalid: index };
    }
    values.push(choiceValue(field, picked, other));
    // A picked option counts even when its value is empty; an Other with no text does not.
    answered.push(picked.size > 0 || (field.other && (other?.trim() ?? "") !== ""));
  }

  return { values, answered };
}
