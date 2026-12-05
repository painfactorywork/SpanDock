DualDock ブラウザー使用量連携（Edge / Chrome）

普段のブラウザーでログインしたまま、GeminiとMuseの表示された使用率をドックへ渡します。
拡張機能が外部へデータを送信することはありません。PC内の受信処理へ使用率・枠・リセット日時だけを渡します。

初回設定
1. このフォルダーを移動しない場所に展開してください。
2. install-host.ps1 をPowerShellで実行します。Python 3が必要です。
   EdgeとChromeの現在のユーザー用NativeMessagingHostsに com.dualdock.usage を登録します。
3. Edgeの「拡張機能の管理」で開発者モードをオンにし、「展開して読み込み」からこのフォルダーを選びます。
4. Geminiの https://gemini.google.com/usage を再読み込みします。
   Museは https://muse.ai/ の「設定 → 一般 → 利用状況」を表示します。
5. 拡張機能の印が ✓ になったらPC側への受信成功です。ドックは約1分以内に更新します。

取得中は対象の使用量画面を表示してください。閉じた後は最終観測値です。
Gemini WebとAntigravity IDEは別の枠です。この拡張機能はIDEの枠を取得しません。
Museは無料プランの週間使用率に対応し、追加トークンは読み取りません。
ページ構造や言語が変わった場合は未取得になることがあります。
テスト用入力による受信処理は検証済みですが、実ブラウザーでの拡張機能読み込みと連携は未検証です。

解除
ブラウザーから拡張機能を削除してください。登録を消す場合は、HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.dualdock.usage と HKCU\Software\Google\Chrome\NativeMessagingHosts\com.dualdock.usage の各キーだけを削除します。
