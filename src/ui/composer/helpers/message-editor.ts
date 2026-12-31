// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  deleteCharBackwardStrict,
  history,
  historyKeymap,
  insertNewline,
  redo,
  standardKeymap,
  undo,
} from "@codemirror/commands";
import {
  Compartment,
  EditorState,
  Facet,
  StateField,
  type Extension,
  type Range,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  keymap,
  placeholder,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import type { RpcAvailableSlashCommand } from "../../../protocol/omp";
import { hasFileIcons } from "../../helpers/file-icon";
import type { ComposerTrigger } from "./detect-trigger";
import { referenceElement } from "./reference-element";
import { commandHint, findReferences, type Reference } from "./references";

/** What the message box needs to know to draw its text. */
interface MessageSettings {
  // File paths the host confirmed exist.
  readonly confirmedPaths: ReadonlySet<string>;
  // The commands omp offers.
  readonly commands: readonly RpcAvailableSlashCommand[];
  // The open search trigger, if any.
  readonly trigger: ComposerTrigger;
  // Text shown while the draft is empty; backticks mark code.
  readonly placeholder: string;
  // Whether the draft can be edited.
  readonly readOnly: boolean;
}

/** One change of the draft made by the composer, with the caret after it. */
export interface MessageEdit {
  // Start of the replaced span.
  readonly from: number;
  // End of the replaced span.
  readonly to: number;
  // Text that replaces the span.
  readonly insert: string;
  // Caret position in the new text.
  readonly caret: number;
}

/** What the rest of the composer may do with the message box. */
export interface MessageInputHandle {
  /** Moves keyboard focus into the message box. */
  focus(): void;
  /** Returns the draft and the selected span, whose ends are equal for a plain caret. */
  read(): { readonly text: string; readonly from: number; readonly to: number };
  /**
   * Applies one change as a single undo step and reports it like a typed one. Returns false, and
   * changes nothing, while the message box is read-only.
   */
  edit(edit: MessageEdit): boolean;
}

const settingsFacet = Facet.define<MessageSettings, MessageSettings | undefined>({
  combine: (values) => values[0],
});
const settingsSlot = new Compartment();

/** Draws a reference in place of the text it stands for. */
class ReferenceWidget extends WidgetType {
  // The icon theme can load after the draft is drawn, which changes a file's icon.
  readonly #hasFileIcons = hasFileIcons();

  /**
   * Wraps one reference.
   *
   * @param reference what the text refers to
   */
  constructor(readonly reference: Reference) {
    super();
  }

  /**
   * Tells whether another widget looks the same, so its element can stay.
   *
   * @param other the widget drawn before
   * @returns true when nothing visible differs
   */
  override eq(other: ReferenceWidget): boolean {
    return (
      this.reference.source === other.reference.source &&
      this.reference.label === other.reference.label &&
      this.reference.icon === other.reference.icon &&
      this.#hasFileIcons === other.#hasFileIcons
    );
  }

  /**
   * Builds the element.
   *
   * @returns the icon and name, without any action
   */
  override toDOM(): HTMLElement {
    return referenceElement(this.reference, false);
  }

  /**
   * Lets the editor place the caret next to a clicked reference.
   *
   * @returns false, so no event is kept from the editor
   */
  override ignoreEvent(): boolean {
    return false;
  }
}

/** Draws the argument shape after a draft that is only a command. */
class HintWidget extends WidgetType {
  /**
   * Wraps one hint.
   *
   * @param hint the argument shape
   */
  constructor(readonly hint: string) {
    super();
  }

  /**
   * Tells whether another hint reads the same.
   *
   * @param other the widget drawn before
   * @returns true when the text is equal
   */
  override eq(other: HintWidget): boolean {
    return this.hint === other.hint;
  }

  /**
   * Builds the element. It is a suggestion and not part of the draft, so screen readers skip it.
   *
   * @returns the dimmed hint
   */
  override toDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = "omp-input-ghost";
    element.setAttribute("aria-hidden", "true");
    element.textContent = this.hint;

    return element;
  }
}

// Where the user is typing. A reference that ends there stays text, because its name can still grow.
const typingAt = StateField.define<number | undefined>({
  create: () => undefined,
  update(value, transaction) {
    if (transaction.docChanged) {
      // Deleting while typing is still typing, unless it goes back to a reference finished before.
      const { head } = transaction.newSelection.main;
      const isTyping =
        transaction.isUserEvent("input.type") ||
        (value !== undefined &&
          transaction.isUserEvent("delete") &&
          !endsReference(transaction.startState, head));

      return isTyping ? head : undefined;
    }

    return transaction.selection ? undefined : value;
  },
});

// Marks text that reads like a reference but can still change, so it keeps its characters.
const unfinishedReference = Decoration.mark({ class: "omp-mention-text" });

/** The drawn draft, and the part of it the caret and Backspace treat as single characters. */
interface MessageDecorations {
  // Everything drawn over the text.
  readonly all: DecorationSet;
  // Only the references drawn in place of their text.
  readonly references: DecorationSet;
}

/**
 * Works out how the draft is drawn: finished references as an icon and a name,
 * the one being typed and the open search as bold text, and the argument
 * shape after a bare command.
 *
 * @param state the editor state
 * @returns the decorations
 */
function decorate(state: EditorState): MessageDecorations {
  const settings = state.facet(settingsFacet);
  if (!settings) {
    return { all: Decoration.none, references: Decoration.none };
  }
  const { confirmedPaths, commands, trigger } = settings;
  const text = state.doc.toString();
  const typing = state.field(typingAt);

  // Text that is still being typed or searched for is only bold.
  const references: Range<Decoration>[] = [];
  const others: Range<Decoration>[] = [];
  for (const { from, to, reference } of findReferences(text, confirmedPaths, commands)) {
    if (trigger && from < trigger.end && trigger.start < to) {
      continue;
    }
    if (to === typing) {
      others.push(unfinishedReference.range(from, to));
    } else {
      references.push(
        Decoration.replace({ widget: new ReferenceWidget(reference) }).range(from, to),
      );
    }
  }

  // An argument search opens before its first character, where there is nothing to mark.
  if (trigger && trigger.start < trigger.end && trigger.end <= text.length) {
    others.push(unfinishedReference.range(trigger.start, trigger.end));
  }
  const hint = commandHint(text, commands);
  if (hint) {
    others.push(Decoration.widget({ widget: new HintWidget(hint), side: 1 }).range(text.length));
  }

  return {
    all: Decoration.set([...references, ...others], true),
    references: Decoration.set(references),
  };
}

const decorations = StateField.define<MessageDecorations>({
  create: decorate,
  update(value, transaction) {
    const { startState, state } = transaction;
    const isUnchanged =
      !transaction.docChanged &&
      startState.facet(settingsFacet) === state.facet(settingsFacet) &&
      startState.field(typingAt) === state.field(typingAt);

    return isUnchanged ? value : decorate(state);
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.all),
    EditorView.atomicRanges.of((view) => view.state.field(field).references),
  ],
});

/**
 * Draws the text of an empty draft, with the parts between backticks as code.
 *
 * @param text the placeholder text
 * @returns the element to show
 */
function placeholderElement(text: string): HTMLElement {
  const element = document.createElement("span");
  // Every second piece of the split sits between a pair of backticks.
  for (const [index, piece] of text.split("`").entries()) {
    if (index % 2 === 1) {
      const code = document.createElement("code");
      code.textContent = piece;
      element.append(code);
    } else {
      element.append(piece);
    }
  }

  return element;
}

/**
 * Turns the settings into the part of the editor that changes with them.
 *
 * @param settings what the message box needs to know
 * @returns the extension
 */
function settingsExtension(settings: MessageSettings): Extension {
  return [
    settingsFacet.of(settings),
    placeholder(() => placeholderElement(settings.placeholder)),
    // The editor names only a plain text placeholder to screen readers, so an element needs this.
    EditorView.contentAttributes.of({
      "aria-placeholder": settings.placeholder.replaceAll("`", ""),
    }),
    EditorState.readOnly.of(settings.readOnly),
  ];
}

/**
 * Creates the state of a message box holding a draft, with the caret at its
 * end and nothing to undo.
 *
 * @param text the draft
 * @param settings what the message box needs to know
 * @param extension the owner's own extension, such as its change listener
 * @returns the editor state
 */
export function messageState(
  text: string,
  settings: MessageSettings,
  extension: Extension,
): EditorState {
  // Offsets count the editor's own line breaks, which are always one character.
  const doc = EditorState.create({ doc: text }).doc;

  return EditorState.create({
    doc,
    selection: { anchor: doc.length },
    extensions: [
      history(),
      keymap.of([
        // VS Code also answers undo keys that reach the page, which would undo twice. The other
        // history keys only undo selections, so they stay with VS Code.
        ...historyKeymap
          .filter(({ run }) => run === undo || run === redo)
          .map((binding) => ({ ...binding, preventDefault: true, stopPropagation: true })),
        // Plain-text editing: no automatic indentation, and one character per Backspace.
        { key: "Enter", run: insertNewline, shift: insertNewline },
        { key: "Backspace", run: deleteCharBackwardStrict, shift: deleteCharBackwardStrict },
        ...standardKeymap,
      ]),
      EditorView.lineWrapping,
      EditorView.contentAttributes.compute(["doc"], ({ doc }): Record<string, string> =>
        doc.length === 0 ? { "data-empty": "" } : {},
      ),
      typingAt,
      settingsSlot.of(settingsExtension(settings)),
      decorations,
      extension,
    ],
  });
}

/**
 * Gives an open message box new settings, keeping its draft, caret and undo history.
 *
 * @param view the editor
 * @param settings the new settings
 */
export function applySettings(view: EditorView, settings: MessageSettings): void {
  view.dispatch({ effects: settingsSlot.reconfigure(settingsExtension(settings)) });
}

/**
 * Tells whether a finished reference ends at a position, so nothing is being searched for there.
 *
 * @param state the editor state
 * @param position the position in the draft
 * @returns true right after a reference
 */
export function endsReference(state: EditorState, position: number): boolean {
  let isEnd = false;
  state.field(decorations).references.between(position, position, (_from, to) => {
    isEnd ||= to === position;
  });

  return isEnd;
}
