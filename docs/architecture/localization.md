# Localization

The extension speaks the language VS Code is set to. This page explains how the language is chosen and delivered, what is translated, what stays English, and what adding a language takes.

## Table of contents <!-- omit in toc -->

- [Choosing the language](#choosing-the-language)
- [What is translated](#what-is-translated)
- [What stays English](#what-stays-english)
- [Adding a language](#adding-a-language)
- [Right-to-left languages](#right-to-left-languages)

## Choosing the language

VS Code decides the display language, and an extension cannot override it. The extension asks VS Code for it, receives the translation catalog VS Code loaded, and serves the same catalog to its webviews. A display language setting can replace this for everything the extension draws itself; its choices are "Follow VS Code", English, and every language the extension ships.

```mermaid
flowchart LR
    L[Display language chosen in VS Code] --> C[Translation catalog VS Code loaded]
    S[Display language setting] -->|follows VS Code or overrides it| C2[Catalog the extension reads]
    C --> C2
    C2 --> H[Extension host]
    C2 -->|boot script inlines it before the page script| W[Chat view and settings page]
    H --> R[Text in the chosen language]
    W --> R
```

| Rule | Reason |
| --- | --- |
| The language follows VS Code or the setting, never the operating system or the repository. Dates and times follow the same language | One source of truth |
| A language without a translation, or a string a translation lacks, shows English | A partial translation stays usable |
| Changing the display language or the setting needs a window reload | The catalog is loaded when the extension starts |
| The host hands the webviews the catalog before their scripts run | Webviews are outside VS Code's own translation, and must still match the rest |
| Command titles and the native Settings UI always follow VS Code's language | VS Code translates the manifest before the extension starts, so an override reaches only what the extension draws itself |

## What is translated

Everything the extension itself writes is translated, in both the host and the webviews.

| Surface | Examples |
| --- | --- |
| Manifest text | Command titles, view and container names, setting descriptions |
| Host messages | Notifications, modal questions and buttons, quick picks, status bar text, panel titles |
| Chat view | Tab strip, transcript labels, composer, palettes, empty states, buttons, tooltips, accessible labels |
| Settings page | Page and group names, setting titles, placeholders, badges |

Setting descriptions come from the manifest catalogs. While the extension follows VS Code, the settings page and the native Settings UI show the same text; with an override, only the settings page switches.

## What stays English

Some text is not the extension's to translate: it is data produced elsewhere, or an identifier the code matches on.

| Surface | Why |
| --- | --- |
| Agent replies, tool output, approvals and question titles from the CLI | Written by `omp` and forwarded unchanged |
| Logs and error detail texts | Bug reports must stay readable by the maintainer |
| Model, provider, tool and skill names | Identifiers reported by the CLI and its providers |
| Setting keys, command ids, setting option values | Compared, stored and forwarded, so they never double as labels |
| Keyboard keys | Named on the keycaps the user has |
| Product names, such as `omp`, Oh My Pi Code and the CLI | Not words to translate |

## Adding a language

A language is a set of translation catalogs, each a copy of an English one with the same keys translated. VS Code reads the manifest catalog for its own UI, and the extension loads the code catalog for its own text. Besides English, the extension ships the languages listed as choices of the display language setting.

| Rule | Why |
| --- | --- |
| Add the locale id to the choices of the display language setting, give it a label in the settings page, and run `bun run gen-manifest-settings` | Without this the language cannot be chosen |
| Name each catalog with VS Code's locale id, such as `it` or `pt-br` | The display language must match it exactly. The manifest translation also serves a region's base language; the code catalog does not |
| Keep every `{0}`, `{1}` placeholder and keep backticked fragments as they are | The settings page renders backticks as code |
| Leave a key out to keep its English text | The check warns instead of failing, so a translation can land in pieces |
| Run the package check after adding catalogs | It fails when a string has a different set of placeholders than its English original, because that string would show its braces |

Contributing a language means translating both catalogs and being ready to review later additions. The maintainer reviews the text before it ships.

## Right-to-left languages

Right-to-left languages are not supported. The webview layout, the transcript and the tool cards assume a left-to-right direction, so Arabic, Hebrew and similar languages would show mirrored controls and misplaced punctuation. Supporting one needs its own change to the layout and stylesheets, not just translated catalogs.
