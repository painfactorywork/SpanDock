# SpanDock

SpanDock は、Windows と Linux（X11）のマルチモニターに対応したドックです。メイン画面とサブ画面でアプリを起動し、時計やサウンドなどのウィジェットを使えます。

## インストール（Windows x64）

1. [SpanDock 0.31.0 for Windows x64 をダウンロード](https://github.com/painfactorywork/SpanDock/releases/download/v0.31.0/SpanDock_0.31.0_x64-setup.exe)します。
2. インストーラーを起動し、画面の案内に従います。インストール完了後に SpanDock を起動します。

各バージョンは [リリース一覧](https://github.com/painfactorywork/SpanDock/releases)に掲載しています。手動更新の際は動画・音楽の小窓とSpanDockを終了してからインストーラーを実行してください。

## 主な操作

- **ドックメニューを開く・閉じる** — ドックの余白を右クリックします。メニュー右上の「×」で閉じられます。
- **アプリを開く** — ドックのアプリアイコンをクリックします。
- **ドックのサイズを変える** — 外枠にポインターを置き、斜めのサイズ変更カーソルが出たところでドラッグします。左右へ動かすと幅、上下へ動かすと高さが変わります。
- **音量を変える** — スピーカーをクリックして、システム音量と各アプリ・プレーヤーの音量を調整します。
- **時計を拡大する** — フリップ時計など、拡大表示に対応した時計ウィジェットをクリックします。
- **テーマと透明度を変える** — ドックメニューから設定を開き、「外観」でドックとウィジェットを設定します。

- **動画の再生で暗転する場合（Windows）** — 「設定 → 一般 → 動画ミニブラウザー」で「ソフトウェア」を選び、動画・音楽の小窓をすべて閉じて開き直してください。

## 更新

0.31.0ではウィジェットの定期処理と拡大アニメーションを改善しました。Windowsでは同梱WebView2の自己修復、動画ミニブラウザーのGPU設定、署名付き更新の再試行にも対応しました。詳細は [0.31.0のリリースノート](https://github.com/painfactorywork/SpanDock/releases/tag/v0.31.0) をご覧ください。

**Windows 0.30.4からアプリ内で更新できます。旧署名鍵の版（0.30.3以前）や、更新に失敗した場合は手動更新してください。** Windows版とLinux版の配布パッケージには検証用の署名（`.sig`）と公開鍵（`SpanDock-updater.key.pub`）を添付しています。Windowsの発行元を示すAuthenticode署名は付いていません。

1. **設定 → 一般 → SpanDock の更新**を開き、「更新を確認」を押します。
2. 新しい版が見つかったら、「更新して再起動」を押します。
3. 自動で更新する場合は、「起動時と6時間ごとに自動インストール」をオンにします。

SpanDock は公式の GitHub Releases から更新を取得し、インストーラーの署名を検証してから適用します。現在の自動更新の配布版は Windows 0.31.0 です。配布ファイルの `latest.json` と `.sig` は自動更新用です。

## Linux 版

Ubuntu 24.04 LTS（x86-64、X11）向けの [SpanDock 0.31.0 をダウンロード](https://github.com/painfactorywork/SpanDock/releases/download/v0.31.0/SpanDock_0.31.0_amd64.deb)できます。

ダウンロード先で次を実行し、アプリ一覧から **SpanDock** を起動します。

```sh
sudo apt install ./SpanDock_0.31.0_amd64.deb
```

Linux版では、モニターごとの起動中アプリ表示、ホバー拡大、アプリ別の音量ミキサー、Wi-FiのSSID選択、Bluetooth機器が報告する電池残量の表示、設定の書き出しに対応します。作業領域の予約はX11の仮想画面の上下端で利用できます。Linux版はご利用の環境向けのパッケージで手動更新してください。

### Debian・Linux Mint・Fedora・Arch Linux 向け検証版

x86_64、glibc 2.39以上、X11セッション向けです。Ubuntu 24.04で起動確認した実行ファイルと各パッケージの中身を照合しました。下記の各環境でのインストールと起動は未確認です。ダウンロードしたフォルダーで、お使いの環境に該当するコマンドを1つだけ実行してください。

| 対象 | ダウンロード | インストール |
|---|---|---|
| Debian 13・Linux Mint 22系 | [deb](https://github.com/painfactorywork/SpanDock/releases/download/v0.31.0/span-dock_0.31.0-1_amd64.deb) | `sudo apt install ./span-dock_0.31.0-1_amd64.deb` |
| Fedora | [RPM](https://github.com/painfactorywork/SpanDock/releases/download/v0.31.0/span-dock-0.31.0-1.x86_64.rpm) | `sudo dnf install ./span-dock-0.31.0-1.x86_64.rpm` |
| Arch Linux | [pkg.tar.zst](https://github.com/painfactorywork/SpanDock/releases/download/v0.31.0/spandock-bin-0.31.0-1-x86_64.pkg.tar.zst) | `sudo pacman -U ./spandock-bin-0.31.0-1-x86_64.pkg.tar.zst` |

インストール後はアプリ一覧の「SpanDock」から起動します。各ファイルの `.sig` はSpanDockの更新用署名です。RPMやpacmanのGPG署名には使えません。

## ソースコードとライセンス

このリポジトリには SpanDock のソースコードが含まれています。ビルド方法は [DEVELOPMENT.md](DEVELOPMENT.md)、参加方法は [CONTRIBUTING.md](CONTRIBUTING.md) をご覧ください。

ソースコードは [MIT License](LICENSE) で公開しています。`src/service-icons/` の各サービスのアイコンと `vendor/` 内の第三者コードは対象外です（[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)）。
