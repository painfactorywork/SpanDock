# SpanDock 0.30.2 の更新

- Windows・macOS・Linux の「設定 → 配置」で、アプリアイコンのサイズを 16〜160 px の範囲で 1 px ずつ調整できます。スライダー操作と数値入力に対応します。
- スタック内の項目を右クリックして「スタックから外す」を選べます。「ウィジェットを編集」の一覧でも追加と取り外しができます。
- Windows のサブ画面で専用スタートメニューが開きます。スタックを開いたときもタスクトレイのアイコンを横一列に維持します。
- 動画用ミニブラウザーは初回描画時に表示します。Windows では動画の描画経路を切り替え、U-NEXT と Apple TV は Microsoft Edge の小窓で開きます。

# 最新の更新内容

[UPDATE-2026-11-18.md](UPDATE-2026-11-18.md) を参照してください。以下には旧版の検証記録や制限を含みます。

# メニュー・AI使用量の更新版

最新の追加内容・連携方法・ビルドの制限は [MENU-AI-UPDATE.md](MENU-AI-UPDATE.md) を参照してください。以下には旧版の記録を含みます。

# 0.2.2 修正候補（Windows実機未検証）

起動の遅さ・フリーズとClaude／ストアアプリのアイコン取得を修正しました。詳細と診断起動の手順は [REPAIR-0.2.2.md](REPAIR-0.2.2.md) を参照してください。以下は0.2.1までの記録です。

# DualDock

> **0.2.0 更新版**：メニュー、設定画面、ウィジェットカタログ、SNS設定の引き継ぎ、サブ画面の「アプリ＋時計／日付＋トレイ」、常駐負荷の削減を追加しました。変更点、対応範囲、未実装の項目は [CHANGES.md](CHANGES.md) を先に確認してください。ウィジェットの表示は設定画面から切り替えられます。以下には旧版の説明も含まれます。

Windows 用の常駐ドックバー。**最初からマルチモニター対応**で、接続している画面ごとに 1 本ずつドックを表示します。lumabar を参考にゼロから作ったオリジナルのアプリで、lumabar のコードや素材は一切使っていません。

Tauri v2（Rust + Web）製。

## 入っているウィジェット

- **時計・日付** — 各画面に表示
- **天気** — Open-Meteo（APIキー不要）。ドックの天気部分をクリックで都市を変更
- **CPU / RAM / ネットワーク** — PC の負荷をリアルタイム表示
- **SNS フォロワー数** — X / Instagram / YouTube。各サービスの API キーを入れて表示（クリックで設定）
- **AI モニター** — 主要 AI サービスの稼働状況（ステータスページ）。キー不要（クリックで設定）
- **タイマー & ストップウォッチ** — タイマーはクリックで開始/一時停止、ダブルクリックで長さ変更、↺でリセット
- **ToDo** — 「＋」で追加、タスク名クリックで完了（完了数/総数を表示）
- **メモ** — クリックで編集できる簡易メモ
- **ディスク空き容量** — 各ドライブの使用率と空き容量
- **暗号資産** — BTC/ETH など。Binance の公開 API（キー不要）。クリックで銘柄変更
- **為替** — USD/JPY など。frankfurter.app（キー不要）。クリックでペア変更
- **世界時計** — 複数都市の現在時刻。クリックで都市変更
- **ポモドーロ** — 25分集中／5分休憩のサイクル
- **GitHub** — フォロワー・公開リポジトリ数（ユーザー名のみでも可、トークンで上限緩和）
- **カレンダー（ICS）** — Google/Outlook/iCloud の公開 ICS を購読して次の予定を表示
- **クイック設定** — Wi-Fi / Bluetooth / 画面 / サウンド の Windows 設定を開く
- **設定（⚙）** — Windows 起動時の自動起動の ON/OFF、ドックの再読み込み
- **アプリ起動ランチャー** — よく使うアプリをドックから起動。「＋」で追加、各ボタンの「✕」で削除

ウィジェットが多くてバーに収まらない場合は、バーを横スクロールできます。不要なウィジェットは `src/index.html` の該当 `<section>` を削除すれば消せます。

トレイアイコンの右クリック →
- **Reload docks** … モニター構成を変えたあとにドックを作り直す
- **Quit DualDock** … 終了

---

## ビルドに必要なもの（Windows）

1. **Rust**（MSVC）: <https://www.rust-lang.org/tools/install> からインストール
2. **Visual Studio Build Tools**（「C++ によるデスクトップ開発」ワークロード）
3. **WebView2 ランタイム**（Windows 11 は標準で入っています。無ければ Microsoft から）
4. **Tauri CLI**:
   ```powershell
   cargo install tauri-cli --version "^2.0"
   ```

Node.js は不要です（フロントエンドは素の HTML/CSS/JS で、ビルド工程がありません）。

## 動かす・ビルドする

プロジェクトのルート（この README がある場所）で:

```powershell
# 開発中（ホットに起動して確認）
cargo tauri dev

# インストーラー（.msi / .exe）を作成
cargo tauri build
```

`cargo tauri build` が成功すると、インストーラーがここにできます:

```
src-tauri/target/release/bundle/msi/*.msi
src-tauri/target/release/bundle/nsis/*-setup.exe
```

単体の実行ファイルは `src-tauri/target/release/dualdock.exe` です。

---

## マルチモニターの仕組み・タスクバー挙動

起動時に接続中のモニターを列挙し、**各画面の下端に全幅で**ドックを 1 本ずつ出します（Windows の標準タスクバーと同じく、各画面に同じものが並びます）。Windows では **AppBar** に登録して画面の作業領域を予約するので、最大化したウィンドウがドックの上に重なりません。モニターを抜き差ししたり解像度を変えたら、**右クリック →「ドックを再読み込み」** で作り直してください。

### 設定（右クリック）

ドックを**右クリック**すると設定メニューが出ます:
- **Windows起動時に自動起動**（ON/OFF 切り替え）
- **サイズ** … 小 / 中 / 大（ドックの高さ）
- **アクセントカラー** … ブルー / パープル / グリーン / オレンジ / ピンク / グラファイト
- **テーマ** … ダーク / ライト
- **時計の見た目** … デジタル / アナログ / セグメント
- **ドックを再読み込み**
- **DualDock を終了**

トレイアイコンからも同じメニューを開けます。見た目の設定はこの PC に保存され、次回も維持されます。

アプリランチャーは**タスクバー風のアイコン**で、マウスを乗せると**拡大**し名前が出ます。「＋」で追加（絵文字アイコンも設定可）、アイコン右上の×で削除します。

### 同じ画面でドックを切り替える

ドック右側の **⇄** を押し、**＋ 新しいドックを作る** を選んで好きな名前を付けます。新しいドックはアプリ追加ボタンから始まります。**表示ウィジェットを選ぶ** やアプリ追加ボタンで配置を作り、**⇄** からドック名を選ぶと、その画面の同じ場所で配置が切り替わります。元の配置に戻すには **標準ドック** を選びます。画面をまたいで連結している場合は、設定で個別ドックに切り替えてから使います。

### AppBar がビルドで問題になった場合

`src-tauri/src/appbar.rs` は Windows 専用で、Windows 以外では検証できない唯一の部分です。万一ここが原因で `cargo tauri dev` のビルドが通らない場合は、次の 2 か所をコメントアウトすれば、予約なし（全幅の下端バー）で動きます:
1. `src-tauri/src/main.rs` の `mod appbar;`
2. 同ファイル内の `appbar::reserve(...)` と `appbar::remove(...)` の行

## よく変えたくなるところ

- **ドックの大きさ・位置** … `src-tauri/src/main.rs` の先頭:
  ```rust
  const DOCK_WIDTH: f64 = 760.0;        // 横幅
  const DOCK_HEIGHT: f64 = 64.0;        // 高さ
  const DOCK_BOTTOM_MARGIN: f64 = 12.0; // 画面下端からの余白
  ```
- **見た目（色・ぼかし・角丸）** … `src/style.css` の `:root` と `#dock`
- **既定の都市** … `src/app.js` の `DEFAULT_CITY`（既定は東京）
- **既定のランチャー** … `src/app.js` の `DEFAULT_APPS`
- **AI モニターの既定サービス** … `src/app.js` の `DEFAULT_AI`（既定は OpenAI と Claude）

### SNS ウィジェットの設定

ドックの SNS 部分をクリックして、サービス・ID・キーを入力します。入力した値はこの PC の中だけに保存されます。

- **YouTube** … チャンネルID（`UC…`）＋ YouTube Data API v3 のキー（Google Cloud で取得）
- **X** … ユーザー名（@なし）＋ X API v2 の Bearer トークン
- **Instagram** … ビジネスアカウントID ＋ 長期アクセストークン（Meta で取得）

外部 API への通信は CORS を避けるため Rust 側（`http_get` コマンド）を通しています。

ウィジェットを足したいときは、`src/index.html` に要素を足し、`src/app.js` に処理を書きます。PC 側の情報が必要なら `src-tauri/src/main.rs` に `#[tauri::command]` を足して、フロントから `invoke("コマンド名")` で呼びます。

---

## 構成

```
dualdock/
├─ README.md
├─ src/                 … フロントエンド（画面）
│  ├─ index.html
│  ├─ style.css
│  └─ app.js
└─ src-tauri/           … バックエンド（Rust）
   ├─ Cargo.toml
   ├─ build.rs
   ├─ tauri.conf.json
   ├─ capabilities/default.json
   ├─ icons/
   └─ src/main.rs
```

## まだ入っていない機能（lumabar にはあるもの）

次の段階で追加予定です。いずれも Windows 専用のネイティブ実装が中心で、実機でのビルド確認が必要です。

- **AppBar で画面を予約**（最大化ウィンドウとドックが重ならないようにする）
- **自動的に隠す**（カーソルを下端に寄せると出てくる）
- **メディア操作**（今再生中の曲の表示、再生/一時停止/曲送りのメディアキー）
- **バッテリー残量**の表示
- **ローカル AI 使用量**（Claude Code / Codex などの使用量の読み取り）
- 音量・明るさのスライダー、Wi-Fi/Bluetooth のその場切り替え（現状は設定画面を開くところまで）

## 備考

- 天気は Open-Meteo（<https://open-meteo.com>）の無料 API を使っています。利用規約の範囲で個人利用してください。
- アイコンは仮のものです。`src-tauri/icons/` を差し替えれば変わります。
- 署名はしていないので、初回起動時に SmartScreen の警告が出ます（「詳細情報」→「実行」）。



## SpanDock の Linux ビルド

対象は Ubuntu 24.04 の x86-64 と X11 セッションです。WebKitGTK 4.1 を使い、Debian パッケージを生成します。

Rust と Node.js を用意し、プロジェクトのルートで実行します。

```sh
sudo apt-get update
sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
npx --yes @tauri-apps/cli@2.13.0 build --bundles deb -- --locked
```

生成先は `src-tauri/target/release/bundle/deb/` です。GitHub Actions の **Build SpanDock for Linux** からも手動でビルドし、成果物を取得できます。

ドックに画面ごとの起動中のアプリを表示し、クリックで切り替えられます。ホバー拡大、設定の書き出し、出力とマイクの音量変更、アプリ別音量ミキサーに対応します。Wi-Fiの切り替えとSSIDの選択にはNetworkManagerを使います。Bluetooth機器の電池残量は、機器がBlueZに通知している場合に表示します。

作業領域の予約は、X11の仮想画面の上下端にあるドックで利用できます。サムネイル付きウィンドウプレビュー、システムトレイの取り込み、自動更新はLinux版では未対応です。

## Windowsの正式ビルドと配布

Windows版は初回のみインストーラーを手動で実行します。アプリの設定で自動更新を有効にすると、以降は署名を検証した更新をセットアップ画面なしで適用し、SpanDockを再起動します。

`build-windows.ps1` を実行すると、署名付きのWindowsインストーラーを作成し、対象のソースを非公開の `painfactorywork/SpanDock-source` にpushします。続いて、インストーラー、更新署名、`latest.json` を公開の `painfactorywork/SpanDock` に登録し、ハッシュが一致した版だけを公開します。新しい配布物を作るときは、先にバージョン番号を更新します。

この手順にはGit Credential ManagerでのGitHub認証と、このPC上のアップデート署名鍵が必要です。ローカルでコンパイルだけ行う場合は `-CompileOnly`、オフラインの場合は `-Offline` を指定します。
