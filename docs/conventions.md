# Pi Agent Extension Conventions

このリポジトリの extension は、TUI・非対話モード（RPC / print / JSON）・セッション分岐での挙動を一貫して保つ最小構成とする。

## 言語

- Human-facing TUI 文言（通知、エラー案内、使い方テキスト）は日本語を基本にする。
- コマンドの `description` やモデルに渡るシステムプロンプト追記文は英語を基本にする。
- コマンド名、CLI 出力、外部ツール固有語は原語を維持する。

## Slash Command とセッション状態

- ユーザー操作のエントリポイントは `pi.registerCommand()` で Slash Command として登録する。
- セッション固有の状態は `pi.appendEntry()` で記録し、`session_start` と `session_tree` で `ctx.sessionManager.getBranch()` からアクティブなブランチの状態を復元する。
- 外部 CLI（例: `git`, `ghq`）の実行は `node:child_process` の直接呼び出しより `pi.exec()` を優先する。

## TUI と非対話モード

- TUI 専用機能（例: `ctx.ui.setFooter()`）は `ctx.hasUI && isTuiMode(ctx)` のときのみ有効化し、RPC / print / JSON モードや UI 未接続時は no-op にする。
- 通知は `lib/tui.ts` の `notifyIfUI()` を経由し、`ctx.hasUI === false` を吸収する。
- カスタム `Component.render(width)` は `readonly string[]` を返し、描画行の表示幅を `truncateToWidth()` で必ず `width` 以下に収める。
- 外部由来のラベル（ディレクトリ名、Git ブランチ名、モデル名、プロバイダ名）はスタイル適用前に `stripTerminalSequences()` と制御文字除去で1物理行に正規化する。
