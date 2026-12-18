# Intel Mac 向けのビルド

macOS 13以降、Xcode Command Line Tools、Rust stable、Node.js 22以降、rsync、zipが必要です。リポジトリのルートで実行してください。

```sh
rustup target add x86_64-apple-darwin
node --test tests/*.test.cjs
bash macos/build.sh
```

Cargo.lockを固定して本体をコンパイルします。Electron、Widevineランタイム、アイコン、アプリのメタデータには公式v0.31.1 Intel DMGを使用し、SHA-256を照合します。取得済みのDMGを使う場合は環境変数 SPANDOCK_BASE_DMG にパスを指定できます。配布物、ソースZIP、チェックサムは dist/ に出力されます。アドホック署名を使います。Appleの公証は含まれません。

## プラットフォーム別の実装

| 機能 | Windows | Linux | macOS |
|---|---|---|---|
| ウィンドウプレビュー | ネイティブ | 初期状態で無効 | Electron。画面収録許可が必要 |
| ファイル検索 | PC検索 | デスクトップ環境に依存 | Spotlightのインデックス内を名前で検索 |
| 設定書き出し | 保存ダイアログ | GTK | ダウンロード先に新規JSONを保存 |
| 音楽 | Windowsメディア連携 | Webプレイヤー | 内蔵Chromiumとユーザー専用ソケット |
| 作業領域予約 | AppBar | X11の制約あり | 未対応 |
| 通知領域 | Windowsトレイ | 初期非表示 | システムトレイの複製は未対応 |

Mac版でプレビュー権限を与えない場合はアプリ名と案内を表示します。アプリとウィンドウの対応付けにmacOSのシステムRubyを使います。検索のコピー方式では選択したAIの画面に貼り付けてください。外部サービスの認証やすべての実機での互換性は保証していません。
