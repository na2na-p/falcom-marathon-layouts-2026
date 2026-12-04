# falcom-marathon-layouts-2026

マラソン配信向けの NodeCG bundle。配信レイアウト(graphics)・操作パネル(dashboard)・サーバーサイド処理(extension)を提供する。

## 技術構成

- ランタイム: NodeCG bundle(extension は Node、dashboard / graphics は React 19 + Vite)
- 言語: TypeScript(strict)
- パッケージ管理: pnpm
- テスト: Vitest
- アーキテクチャ: DDD / Clean Architecture(`domain` ← `application` ← `infrastructure` ← `bundle`)

## 必要環境

- Node.js・pnpm: [mise](https://mise.jdx.dev/) で `mise.toml` の版を入れる(`mise install`)

```bash
mise install
pnpm install
```

## コマンド

```bash
pnpm run type-check   # 型検査
pnpm run lint         # ESLint(規約の機械強制)
pnpm run test         # 全テスト(Vitest)
pnpm run test:unit    # 単体テスト
pnpm run test:scenario # シナリオテスト
pnpm run build        # dashboard / graphics / extension をビルド
```

## ディレクトリ構成

```
src/
  domain/          # エンティティ・値オブジェクト・ドメインサービス・Result/AppError
                   # (AppError は code + 内部 message + cause で構成し、
                   #  dashboard 表示は code 別のオペレーター向け文言
                   #  `USER_MESSAGES` を経由する。内部 message は log 専用。)
  application/     # UseCase
  infrastructure/  # Replicant Repository / Sheets Gateway などの外部結合
  bundle/
    extension/     # NodeCG extension(Node)
    dashboard/     # 操作パネル(React)
    graphics/      # 配信レイアウト(React)
schemas/           # Replicant JSON Schema
```

ビルド成果物は `dist/` 配下の `extension/` `dashboard/` `graphics/` に出力される(バージョン管理対象外)。

## コーディング規約(ESLint で機械強制)

- `let` / `as`(型アサーション。`as const` は可)/ `any` の使用禁止
- 破壊的操作の禁止(非破壊 API を使用)
- import は `@/` エイリアスを使用(相対 import 禁止)
- 層の依存方向を強制(内側の層は外側の層に依存しない)

## 起動方法

### 配信オペレーターの基本操作

通常の操作はダッシュボードの「配信進行」パネルで行う。上部に配信中の現在と次のゲームが表示され、その下にタイマーと走者操作がまとまっている。

1. 走者の完走またはリタイアを確定する。
2. 「次のゲームへの切替を準備」を押し、内容を確認する。
3. 未反映の変更を確認して「配信に反映する」を押す。最後のゲームでは終了準備になる。

順番変更、中止、バックアップ追加は未反映の変更として一覧に積まれる。「変更を取り消す」はまだ配信へ反映していない変更だけを取り消す。予定のゲームへ今すぐ切り替える操作は別枠にあり、未反映の変更や計測中は実行できない。

### ローカル(ホスト Node で NodeCG bundle を直接動かす)

```bash
mise install
pnpm install
pnpm run build           # dist/{dashboard,graphics,extension,package.json} を生成
# 別途 NodeCG 本体(>=2.6.0)が必要。
cd /path/to/nodecg
ln -s /path/to/falcom-marathon-layouts-2026/dist bundles/falcom-marathon-layouts-2026
# NodeCG を起動する。
```

### Docker(配信者向け・推奨)

Docker / Docker Compose v2 がインストールされた環境で:

```bash
docker compose -f compose.yml up -d --build   # 初回 build + バックグラウンド起動
docker compose -f compose.yml logs -f         # ログ追跡
docker compose -f compose.yml down            # 停止
```

- ダッシュボード: `http://localhost:9090/`
- グラフィックス: `http://localhost:9090/bundles/falcom-marathon-layouts-2026/graphics/`
- 設定ファイルは `./cfg/nodecg.json`(`host: 0.0.0.0` / `port: 9090` を既定で固定)。
- Replicant の永続化は `./db/`、NodeCG ログは `./logs/` に出力される(volume mount)。

### Docker(開発者向け・hot reload)

`compose.dev.yml` はソース変更を検知して bundle を再 build し、NodeCG に反映する watcher 構成:

```bash
docker compose -f compose.dev.yml up -d
docker compose -f compose.dev.yml logs -f bundle-watch   # 初回 build 完了確認
```

- 初回起動時は `bundle-watch` が `pnpm install` + 初回 build を行うため、graphics/dashboard が応答するまで数十秒待つ。
- `src/` の変更で `vite build --watch` / `tsup --watch` が走り、`dist/` が更新される。NodeCG はその bundle を読み直す。

### ソースからの利用と保存値の移行

本リポジトリはソースのみを公開している。ビルド済みイメージ、チャート、タグ、GitHub Release は配布していない。上記の手順で自分でビルドして使う。

旧名のバンドル(`falcom-marathon-layouts`)から更新する場合、OBS の URL とバンドルの配置先を新しい名前に合わせる。
永続化済みの Replicant はバンドル名を名前空間として保存されるため、そのままでは引き継がれず、既定値で起動する。
保存値を引き継ぐ場合は、次の順で行う。

1. NodeCG を停止する。保存値は起動時に読み込まれるため、稼働中に DB を編集しても反映されず、後の保存と競合する。
2. DB をバックアップする。
3. 新しい名前空間 `falcom-marathon-layouts-2026` に、同名の Replicant の行が無いことを確かめる。
   ある場合は上書きせず、どちらを残すかを決めてから進める。
4. 旧名前空間 `falcom-marathon-layouts` の行だけを、新しい名前空間へ移す。
5. NodeCG を起動する。

### OBS Browser Source 設定

| 項目 | 値 |
| --- | --- |
| URL | `http://localhost:9090/bundles/falcom-marathon-layouts-2026/graphics/` |
| 幅 | `1920` |
| 高さ | `1080` |
| カスタム CSS | (未指定で OK) |
| シャットダウン時にソースを更新 | 任意 |
| ソースがアクティブでないときにシャットダウン | 任意 |

### 外部 graphics 素材(URL)

`config.env` から次の任意の URL を NodeCG bundle に渡すと、graphics のロゴ・役割アイコン・BGM アイコンを差し替えられる。値は `http://` または `https://` の絶対 URL とし、空欄や不正な URL は既定表示に戻る。

```dotenv
GRAPHICS_EVENT_LOGO_URL=
GRAPHICS_RUNNER_ICON_URL=
GRAPHICS_COMMENTATOR_ICON_URL=
GRAPHICS_BGM_ICON_URL=
```

通常の NodeCG 起動では、これらを起動プロセスの環境変数として渡す。変更は extension の起動時に読み込まれるため、反映には NodeCG を再起動する。URL が未設定・不正、または画像の読み込みに失敗した場合は、配信画面の同じ矩形に中立の代替表示を出す。

配信先プラットフォーム(Twitch / YouTube / ニコニコ)と X のハンドル用アイコンはいずれもコード同梱の svg で、上記の外部 URL 差し替え対象には含まれない。ライセンス表記は [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) を参照。同ファイルと `licenses/` 配下のライセンス写しは、配布物(dist / Docker イメージ)にも同梱される。

### メトリクス

アプリ指標の名前・ラベル・判定上の注意は [メトリクスリファレンス](docs/metrics.md) を参照。

extension は専用 HTTP サーバで Prometheus 形式のメトリクスを返す。

| 環境変数 | 既定 | 説明 |
| --- | --- | --- |
| `METRICS_PORT` | 未設定(無効) | メトリクス用ポート。0..65535 の整数、9090 は使用不可。0 は動的ポート割当 |
| `APP_VERSION` | 未設定 | Sentry の release。メトリクスでは未設定時に `package.json` の version を使う。chart がイメージのタグを渡す |
| `SENTRY_DSN` | 空(無効) | サーバーのエラー送信先 |
| `SENTRY_FRONTEND_DSN` | 空(無効) | dashboard / graphics のエラー送信先。非永続 Replicant でブラウザに渡す |
| `SENTRY_ENVIRONMENT` | 空 | `staging` / `production` などの環境名 |

`GET /metrics` でプロセス CPU・メモリ・イベントループ遅延などの既定メトリクスと、
`falcom_marathon_extension_info{version="<package version>"} 1` を取得できる。
不正な設定や待受・収集の失敗は warn に記録し、配信は継続する。

Helm Chart では既定で Pod の 9464 番ポートを使う。NodeCG の 9090 番ポートとは独立し、
Service / Gateway / HTTPRoute には公開しない。ローカルでは起動プロセスへ `METRICS_PORT=9464` を渡す。
Chart の既定値ではログ・メトリクスを収集しない。Alloy の収集先を確認してから
`metrics.scrapeAnnotations.enabled=true`、または Prometheus Operator 用の
`metrics.podMonitor.enabled=true` を指定する。ログ収集は `podAnnotations` に
`k8s.grafana.com/logs: "true"` を指定して有効にする。

Sentry は DSN を設定した側だけ有効になる。DSN はリポジトリやイメージに含めず、実行時の環境変数で渡す。
ブラウザ用 DSN はクライアントへ公開される。
同じイメージを使い、`SENTRY_ENVIRONMENT` で環境を分ける。収集対象は例外のみで、
トレース・Replay・ログ収集・PII の自動収集は無効。

## ライセンス

[MIT License](LICENSE)。同梱しているアイコンの由来とライセンスは [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) を参照。
各サービスやイベントの名称・ロゴは、それぞれの権利者の商標であり、このライセンスの対象ではない。
