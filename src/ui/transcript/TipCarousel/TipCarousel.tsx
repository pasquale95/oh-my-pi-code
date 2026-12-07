// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { Fragment, useState, type KeyboardEvent, type ReactNode } from "react";
import { selectContainerToggle } from "../../app/helpers/container-toggle";
import { ContextRingGlyph } from "../../components/ContextRingGlyph/ContextRingGlyph";
import { Icon } from "../../components/Icon/Icon";
import { isMacPlatform } from "../../helpers/platform";
import type { HostStore } from "../../state/store";
import { useHostSelector } from "../../state/use-host-selector";
import { applicableTips, TIP_KIND_ICONS, type Tip, type TipToken } from "../helpers/tips";

/** How full the sample context ring in a tip looks. */
const SAMPLE_CONTEXT_PERCENT = 60;

/** The words a screen reader says for each key symbol or arrow. */
const KEY_NAMES: ReadonlyArray<readonly [string, string]> = [
  ["⌘", " Command "],
  ["⇧", " Shift "],
  ["↑", " Up "],
];

/** The codicon that draws each arrow key. */
const ARROW_ICONS: Record<string, string> = {
  Right: "arrow-right",
  Left: "arrow-left",
  Up: "arrow-up",
  Down: "arrow-down",
  "↑": "arrow-up",
};

/**
 * Draws one inline token of a tip the way the control or key it names looks.
 *
 * @param token the token to draw
 * @returns the token element
 */
function TokenView({ token }: { token: TipToken }): ReactNode {
  switch (token.kind) {
    case "icon":
      return (
        <span className="omp-tip-control">
          <Icon name={token.name} />
        </span>
      );
    case "ring":
      return (
        <span className="omp-tip-control">
          <ContextRingGlyph percent={SAMPLE_CONTEXT_PERCENT} />
        </span>
      );
    case "key":
      // Arrow keys are drawn as arrow icons; every other key stays as text. Symbols and icons
      // are read as their key names.
      const keys = isMacPlatform() ? token.mac : token.other;
      return (
        <kbd
          role="img"
          aria-label={KEY_NAMES.reduce(
            (text, [symbol, name]) => text.replaceAll(symbol, name),
            keys,
          ).replaceAll("+", " ")}
        >
          {keys
            .split(/(Right|Left|Up|Down|↑)/)
            .map((part, index) =>
              index % 2 === 1 ? <Icon key={index} name={ARROW_ICONS[part] ?? "arrow-up"} /> : part,
            )}
        </kbd>
      );
    case "code":
      return <code className="omp-tip-code">{token.text}</code>;
  }
}

/**
 * Writes a tip's sentence, replacing each `{n}` placeholder with its token.
 *
 * @param tip the tip to write
 * @returns the sentence with its tokens inline
 */
function TipText({ tip }: { tip: Tip }): ReactNode {
  // Splitting on a capturing group leaves each placeholder's number at the odd positions.
  const parts = tip.text().split(/\{(\d+)\}/);

  return parts.map((part, index) => {
    const token = index % 2 === 1 ? tip.tokens[Number(part)] : undefined;

    return token ? (
      <TokenView key={index} token={token} />
    ) : (
      <Fragment key={index}>{part}</Fragment>
    );
  });
}

/**
 * Shows one tip about the extension at a time on the start screen, starting at a random one.
 * The arrows beside the card and the left and right keys step through the tips; the close button turns tips off.
 *
 * @param store the host store supplying the pane state some tips depend on and receiving the dismissal
 * @returns the tip card
 */
export function TipCarousel({ store }: { store: HostStore }): ReactNode {
  const container = useHostSelector(store, selectContainerToggle);
  const tips = applicableTips(container);

  // The first tip is random per mount; the index is reduced when the list shrinks under it.
  const [start] = useState(() => Math.floor(Math.random() * tips.length));
  const [step, setStep] = useState(0);
  const index = (start + step) % tips.length;
  const tip = tips[index];
  if (!tip) {
    return null;
  }

  /**
   * Moves to the next or previous tip, wrapping at either end.
   *
   * @param direction 1 for the next tip, -1 for the previous one
   * @returns nothing
   */
  const move = (direction: 1 | -1) => setStep((current) => current + direction + tips.length);

  /**
   * Steps through the tips with the arrow keys while focus is inside the card.
   *
   * @param event the key press
   */
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // A modified arrow is a pane-focus shortcut, not a request for another tip.
    if (event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    if (event.key === "ArrowRight") {
      move(1);
    } else if (event.key === "ArrowLeft") {
      move(-1);
    }
  };

  return (
    <div className="omp-tips-carousel" onKeyDown={onKeyDown}>
      <button
        type="button"
        className="omp-icon-button"
        aria-label={l10n.t("Previous tip")}
        title={l10n.t("Previous tip")}
        onClick={() => move(-1)}
      >
        <Icon name="chevron-left" />
      </button>
      <section className="omp-tips" aria-roledescription="carousel" aria-label={l10n.t("Tips")}>
        <span className="omp-tip-badge">
          <Icon name={TIP_KIND_ICONS[tip.kind]} />
        </span>
        <span className="omp-tip-label">{l10n.t("Tip")}</span>
        <button
          type="button"
          className="omp-icon-button omp-tips-close"
          aria-label={l10n.t("Hide tips")}
          title={l10n.t("Hide tips")}
          onClick={() => store.sendIntent({ kind: "dismissTips" })}
        >
          <Icon name="close" />
        </button>
        {/* Every tip shares one grid cell, so the card is as tall as the longest tip and never resizes. */}
        <div className="omp-tip-texts" aria-live="polite">
          {tips.map((candidate) => (
            <p
              key={candidate.id}
              className="omp-tip-text"
              data-active={candidate === tip ? "" : undefined}
              aria-hidden={candidate === tip ? undefined : true}
            >
              <TipText tip={candidate} />
            </p>
          ))}
        </div>
      </section>
      <button
        type="button"
        className="omp-icon-button"
        aria-label={l10n.t("Next tip")}
        title={l10n.t("Next tip")}
        onClick={() => move(1)}
      >
        <Icon name="chevron-right" />
      </button>
    </div>
  );
}
