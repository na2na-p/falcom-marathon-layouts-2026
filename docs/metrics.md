# メトリクス

`METRICS_PORT` を設定すると、NodeCG とは別の HTTP サーバーが `GET /metrics` を公開する。
Registry は extension の起動ごとに独立する。カウンターは再起動でリセットされる。
未設定時は recorder が何も記録せず、メトリクス登録・status 取得・監視用タイマーも作成しない。
停止時は監視用タイマーを解除し、取得中のリクエストを中断する。

ラベルは以下の固定値のみを使用する。ゲーム名・走者名・楽曲名・URI・エラーメッセージは含めない。
時刻は Unix epoch 秒。値が不明な時刻はサンプル自体が存在せず、0 で代用しない。

## BGM

BGM 未設定時は、この表のうち `falcom_marathon_bgm_configured 0` だけを公開する。
status sampler も作成しない。Spotify 連携の指標は独立して公開する。
状態 gauge は scrape 時に既存の Replicant、接続登録簿、sampler の直近成功値を読む。
`state` ラベルの gauge は列挙した各状態を公開し、現在値だけを 1、残りを 0 にする。

| 名前 | 型 | ラベル | 意味 |
| --- | --- | --- | --- |
| `falcom_marathon_bgm_configured` | gauge | なし | BGM の設定あり=1、なし=0 |
| `falcom_marathon_bgm_player_connected` | gauge | なし | go-librespot の events WebSocket 接続中=1 |
| `falcom_marathon_bgm_playback_state` | gauge | `state="playing\|paused\|stopped"` | `bgmStatus.playbackState` |
| `falcom_marathon_bgm_play_requested` | gauge | なし | 再生するという操作者の意図。成功した `bgm:play` / `bgm:playTrack` で 1、成功した `bgm:stop` で 0 |
| `falcom_marathon_bgm_pcm_relay_clients` | gauge | なし | PCM relay に接続している待機画面の数 |
| `falcom_marathon_bgm_pcm_relayed_bytes_total` | counter | なし | FIFO 由来のフレーム整列済みデータを broadcast に渡したバイト数。受信者数は掛けない |
| `falcom_marathon_bgm_track_changes_total` | counter | なし | 非空の曲 URI が前回の曲から変わった回数。最初の曲取得も含む。同じ URI の重複通知は含めない |
| `falcom_marathon_bgm_last_track_change_timestamp_seconds` | gauge | なし | 最後に曲の変更を観測した時刻。初回変更前は存在しない |
| `falcom_marathon_bgm_context_state` | gauge | `state="playlist\|other\|none"` | status の `context_uri` が設定プレイリスト URI と完全一致なら playlist、空・未取得なら none、それ以外は other |
| `falcom_marathon_bgm_repeat_enabled` | gauge | なし | status の実際の `repeat_context`。有効=1。初回取得前は存在しない |
| `falcom_marathon_bgm_shuffle_enabled` | gauge | なし | status の実際の `shuffle_context`。有効=1。初回取得前は存在しない |
| `falcom_marathon_bgm_player_status_last_success_timestamp_seconds` | gauge | なし | 最後に status の取得・検証に成功した時刻。初回成功前は存在しない |
| `falcom_marathon_bgm_player_status_failures_total` | counter | なし | 定期 status 取得の失敗回数。HTTP エラー・不正なレスポンス・タイムアウトを含む |
| `falcom_marathon_bgm_repeat_setting` | gauge | なし | `bgmPlaybackModes.repeat` にある操作者の設定。有効=1 |
| `falcom_marathon_bgm_shuffle_setting` | gauge | なし | `bgmPlaybackModes.shuffle` にある操作者の設定。有効=1 |
| `falcom_marathon_spotify_link_connected` | gauge | なし | `spotifyLink.connected`。連携済み=1 |
| `falcom_marathon_spotify_token_expires_timestamp_seconds` | gauge | なし | `spotifyLink.expiresAt`。認可時刻から求めたリフレッシュトークン失効の目安。アクセストークンの失効時刻ではない。不明時は存在しない |

`play_requested` は、操作前は最初に観測した再生状態で初期化する（playing=1、paused/stopped=0）。
観測前は 0。操作または初回観測の後は、再生イベントによって意図を上書きしない。
プレイヤーが予期せず停止しても、操作者が stop に成功するまで 1 を保つ。

`GET /status` は 15 秒ごとに取得し、リクエストと本文読込を含めて 2 秒で打ち切る。
scrape は通信を開始しない。失敗時も context/repeat/shuffle の直近成功値と最終成功時刻を保持する。
取得値の鮮度は `player_status_last_success_timestamp_seconds` と合わせて判断する。
station URI がプレイリスト ID を含んでいても、URI が完全一致しなければ `other` になる。

PCM relay は再生状態を参照せず、FIFO に実際に届いたデータだけを配信する。
paused/stopped で writer が書き込まなければ、EOF/EAGAIN の間は何も送らない。
relay が無音フレームを生成することはない。writer が無音 PCM を送った場合は、そのバイトも計上する。
このカウンターは非ゼロ振幅・OBS での実際の可聴音・ブラウザーでの再生完了を保証しない。
接続数が 0 でも FIFO を読み進めて broadcast を呼ぶため、バイト数は増える。
最大 3 バイトのフレーム端数は次回へ持ち越し、配信時に計上する。

## 進行操作

| 名前 | 型 | ラベル | 意味 |
| --- | --- | --- | --- |
| `falcom_marathon_message_acks_total` | counter | `message`, `result="ok\|error"`, `code` | 各メッセージの処理結果。3 つの登録経路で共通の ack ラッパーから一度計上する |
| `falcom_marathon_live_mirror_writes_total` | counter | `result="ok\|error"` | 直列化されたミラー試行の結果。前段のカタログ・Run 読込失敗も error。合体で省略された書込は数えない |
| `falcom_marathon_live_mirror_last_success_timestamp_seconds` | gauge | なし | 最後にミラー書込が成功した時刻。初回成功前は存在しない |
| `falcom_marathon_master_import_total` | counter | `result="ok\|error"` | マスタ取込ハンドラーの結果。入力不正も error |
| `falcom_marathon_master_import_last_success_timestamp_seconds` | gauge | なし | 最後にマスタ取込が成功した時刻。初回成功前は存在しない |
| `falcom_marathon_recalculate_total` | counter | `result="ok\|error"` | 操作後と周期実行を含む再計算の結果 |
| `falcom_marathon_recalculate_warnings` | gauge | なし | 直近の再計算が返した警告の数。未実行・失敗時は 0 |
| `falcom_marathon_schedule_entries` | gauge | `status="scheduled\|current\|closing\|finished\|cancelled"` | `liveSchedule.entries` の状態別件数 |
| `falcom_marathon_timer_state` | gauge | `state="notStarted\|running\|paused\|finished\|forfeit"` | `timerDisplay.status`。現在の状態だけ 1 |

`message` は共通ハンドラー表のメッセージ名、`BGM_MESSAGE_NAMES`、`SPOTIFY_MESSAGE_NAMES` の値。
`code` は成功時に空文字、失敗時に `VALIDATION`、`NOT_FOUND`、`CONFLICT`、`EXTERNAL`、
`INTERNAL`、`NOT_IMPLEMENTED`、`INVARIANT` のいずれか。
メッセージ名やエラー文言からラベルを生成しない。

ack が error でも、ミラー等の事後処理が失敗したとは限らない。
逆にミラーは best-effort のため、書込 error でも進行操作の ack は ok になり得る。

## プロセス

既存の `process_*`、`nodejs_*`、`falcom_marathon_extension_info{version}` も同じ Registry で公開する。
メトリクスの収集失敗は HTTP 500 とログに留め、ハンドラーや音声中継の結果には影響させない。
