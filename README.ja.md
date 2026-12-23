# pi-extensions

個人用のミニマルな pi coding-agent extensions です。Pi 1.10.0 以降が必要です。

[English](./README.md)

## 使い方

個人のワークフロー向けに最適化しているため、破壊的変更や削除を頻繁に行います。TUI の通知メッセージは日本語のみ対応しています。そのまま使うより、pi にベースとして渡して自分向けに調整することをおすすめします。

```text
https://github.com/shuymn/pi-extensions/tree/main/extensions/<extension-name> をベースに、自分のワークフロー向けの pi extension を作ってください。
```

そのまま使う場合は、パッケージをインストールし、`pi config` で必要な拡張機能だけを有効にしてください。

```bash
pi install https://github.com/shuymn/pi-extensions
pi config
```

## 利用可能な extensions

- `add-dir` — `/add-dir <path|ghq:query>`、`/list-dir`、`/remove-dir` で現在のセッションブランチに追加のワークスペースディレクトリを登録します。
- `statusline` — TUI フッターを待機時刻・プロジェクト名・Git ブランチ・モデル・thinking レベル・ターン実行時間・コンテキスト使用率の1行カラー表示に置き換えます。有効化すると標準フッターの他の統計行や拡張ステータス表示は非表示になります。
