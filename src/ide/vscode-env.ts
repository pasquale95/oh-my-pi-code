// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as vscode from "vscode";

/**
 * The thin facade every other ide/* file imports `vscode` through, so
 * tier-3 tests can stub narrow slices without a full editor.
 */
export class VscodeEnv {
  readonly window = vscode.window;
  readonly workspace = vscode.workspace;
  readonly commands = vscode.commands;
  readonly env = vscode.env;
  readonly l10n = vscode.l10n;
  readonly languages = vscode.languages;
  readonly extensions = vscode.extensions;
  readonly authentication = vscode.authentication;
  readonly debug = vscode.debug;
  readonly ColorThemeKind = vscode.ColorThemeKind;
  readonly ConfigurationTarget = vscode.ConfigurationTarget;
  readonly ViewColumn = vscode.ViewColumn;
  readonly Uri = vscode.Uri;
  readonly Disposable = vscode.Disposable;
  readonly CancellationTokenSource = vscode.CancellationTokenSource;
  readonly RelativePattern = vscode.RelativePattern;
  readonly FileType = vscode.FileType;
  readonly Position = vscode.Position;
  readonly Selection = vscode.Selection;
  readonly Range = vscode.Range;
  readonly DiagnosticSeverity = vscode.DiagnosticSeverity;
  readonly TabInputText = vscode.TabInputText;
  readonly TabInputTextDiff = vscode.TabInputTextDiff;
  readonly DebugStackFrame = vscode.DebugStackFrame;
}
