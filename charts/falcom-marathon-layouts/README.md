# falcom-marathon-layouts Helm Chart

NodeCG 製のマラソン (RTA) 配信レイアウト bundle を Kubernetes へデプロイする Helm Chart。

NodeCG は Replicant の状態を Pod 内の LevelDB に持つため、StatefulSet で 1 replica 固定とし、`volumeClaimTemplates` の PVC で永続化する。
公開は Gateway API を使う。chart 内に Gateway を作るか (`gateway.enabled`)、HTTPRoute を作るか (`httpRoute.enabled`) を独立に切り替えられるため、既存の共有 Gateway へ相乗りもできる。
Google Sheets API の認証は Workload Identity Federation を使い、鍵ファイルは持たない。ServiceAccount への紐付けは `serviceAccount.annotations` で設定する。
スプレッドシート ID は `sheets.*` に直接書くか、`extraObjects` の ExternalSecret が作る Secret を `secret.name` で参照して env へ流す。
イメージとチャートは配布していない。利用者がリポジトリの Dockerfile からイメージをビルドし、自分のレジストリへ push して使う。

## 前提

| 要件 | 内容 |
|---|---|
| Helm | v3.x |
| Kubernetes | 1.27+ |
| Gateway API | `gateway.enabled` / `httpRoute.enabled` のとき CRD と controller (traefik / istio 等) が必要 |
| External Secrets Operator | ExternalSecret を使う場合に必要 |

## インストール

リポジトリのルートでイメージをビルドし、自分のレジストリへ push する。`IMAGE_REPOSITORY` は利用先に置き換える。

```bash
IMAGE_REPOSITORY=registry.example.com/falcom-marathon-layouts-2026
docker build -t "$IMAGE_REPOSITORY:local" .
docker push "$IMAGE_REPOSITORY:local"
```

最小構成 (Gateway 無効・Secret 無し) で、作成したイメージを指定する。

```bash
helm install marathon charts/falcom-marathon-layouts \
  --namespace marathon --create-namespace \
  --set image.repository="$IMAGE_REPOSITORY" \
  --set image.tag=local
```

`sheets.*` も `secret.name` も未設定のままだと Google Sheets 連携は未設定モードになるが、NodeCG とレイアウト表示は動く。
動作確認は port-forward が手軽。

```bash
kubectl --namespace marathon port-forward svc/marathon-falcom-marathon-layouts 9090:9090
# ブラウザ:           http://localhost:9090/
# OBS Browser Source: http://localhost:9090/bundles/falcom-marathon-layouts-2026/graphics/
```

よく上書きする values は次のとおり。
全 key は [`values.yaml`](./values.yaml) を参照。

| key | 既定 | 説明 |
|---|---|---|
| `image.repository` | `falcom-marathon-layouts-2026` | 自分でビルドして push したイメージのリポジトリ |
| `image.tag` | `""` | 空のとき `Chart.appVersion` を採用 |
| `service.port` | `9090` | NodeCG の listen ポート |
| `metrics.enabled` | `true` | 専用メトリクスサーバの環境変数と container port を設定 |
| `metrics.port` | `9464` | Pod 内のメトリクスポート (`METRICS_PORT`) |
| `metrics.scrapeAnnotations.enabled` | `false` | Alloy 向け scrape annotation を生成 |
| `metrics.podMonitor.enabled` | `false` | Prometheus Operator 向け PodMonitor を生成 |
| `metrics.podMonitor.labels` | `{}` | PodMonitor の追加 metadata label |
| `metrics.podMonitor.interval` | `""` | scrape 間隔。空なら省略 |
| `metrics.podMonitor.relabelings` | `[]` | endpoint の target relabeling 設定 |
| `metrics.podMonitor.metricRelabelings` | `[]` | endpoint の metric relabeling 設定 |
| `podAnnotations` | `{}` | Pod の追加 annotation。ログ収集も明示して有効化 |
| `gateway.enabled` | `false` | chart 内に Gateway を生成するか |
| `gateway.className` | `traefik` | GatewayClass 名 |
| `httpRoute.enabled` | `false` | HTTPRoute を生成するか |
| `httpRoute.parentRefs` | `[]` | 外部 Gateway 参照 (`gateway.enabled=false` のとき必須) |
| `httpRoute.hostnames` | `[]` | HTTPRoute の hostnames |
| `persistence.size` | `8Gi` | PVC の要求サイズ |
| `persistence.storageClassName` | `""` | 空で cluster 既定の StorageClass |
| `serviceAccount.annotations` | `{}` | WIF 紐付け等の annotation |
| `sheets.masterId` | `""` | master スプレッドシート ID (直書き) |
| `sheets.liveId` | `""` | live スプレッドシート ID (直書き) |
| `sheets.liveTabGid` | `""` | live タブの gid (直書き) |
| `sheets.liveAnchorName` | `""` | live タブ上の名前付き範囲の名前(ヘッダ行の A セル)。指定するとその行から書き、上の行に触れない |
| `secret.name` | `""` | sheets ID を env へ流す参照 Secret 名 |
| `extraObjects` | `[]` | 追加マニフェストの差込口 |
| `bgm.enabled` | `false` | 待機画面 BGM (sidecar / config / Service ポート / HTTPRoute ルール) を有効化するか |
| `bgm.playlistUri` | `""` | 再生する Spotify プレイリスト URI (空だと BGM は不起動) |
| `bgm.pcmWsPort` | `9091` | PCM 配信 WebSocket のポート (graphics の接続先) |
| `bgm.credentials.existingSecret` | `""` | go-librespot の `state.json` を持つ既存 Secret 名 |
| `bgm.config.deviceName` | `falcom-marathon-bgm` | Spotify Connect のデバイス名 |
| `bgm.image.repository` / `bgm.image.tag` | `ghcr.io/devgianlu/go-librespot` / `v0.10.5` | go-librespot sidecar イメージ(公式。busy loop の修正は v0.9.0 以降に収録) |
| `bgm.initImage` | `busybox:1.37` | config 組み立て initContainer のイメージ |
| `bgm.livenessProbe.*` | `enabled: true` / 30s 間隔 | sidecar 内から `GET /status` を叩く応答死活(API は loopback のみ bind のため exec probe)。無応答時に kubelet が sidecar を再起動する |
| `bgm.resources` | 控えめな既定 | sidecar / initContainer の resources (nodecg 本体とは分離) |
| `bgm.spotify.clientId` | `""` | Spotify 連携 (曲一覧・編集) のクライアント ID (`bgm.enabled=true` 前提・空だと連携は不起動) |

## メトリクスとログ

`metrics.enabled=true` (既定) で、extension の専用ポートへ `GET /metrics` を配信する。
`METRICS_PORT` と container port `metrics` を Pod に設定する。既定では収集を開始しない。
Service / Gateway / HTTPRoute へのポート追加は行わない。

Alloy の収集先を確認し、`metrics.scrapeAnnotations.enabled=true` で
`k8s.grafana.com/scrape`・`k8s.grafana.com/scrape_port`・`k8s.grafana.com/scrape_path` を付与する。
`podAnnotations` に指定した追加 annotation も併用できる。

Prometheus Operator を使う cluster では `metrics.podMonitor.enabled=true` にする。
`monitoring.coreos.com/v1` の PodMonitor CRD が必要。`metrics.podMonitor.labels` は metadata に、
`interval`・`relabelings`・`metricRelabelings` は単一の endpoint に反映する。
`metrics.enabled=false` にすると、子設定が有効でも
メトリクス用の環境変数・ポート・scrape annotation・PodMonitor は生成しない。

ログ収集は `podAnnotations` に `k8s.grafana.com/logs: "true"` を指定して有効にする。

## Google Sheets 認証 (Workload Identity Federation)

bundle は Google Sheets API へ ADC (Application Default Credentials) で接続する。鍵ファイルは配布せず、Pod の Kubernetes ServiceAccount を Google IAM へ Workload Identity Federation で紐付けて認証する。

事前に GCP 側を用意する。

1. bundle がなりすます Google ServiceAccount (GSA) を作り、対象スプレッドシートを共有 (閲覧・編集) する。
2. GKE の場合: cluster で Workload Identity を有効化し、KSA → GSA の紐付けを許可する。

   ```bash
   gcloud iam service-accounts add-iam-policy-binding \
     <gsa>@<project>.iam.gserviceaccount.com \
     --role roles/iam.workloadIdentityUser \
     --member "serviceAccount:<project>.svc.id.goog[<namespace>/<ksa>]"
   ```

3. chart 側は KSA に GSA を指す annotation を付ける。`<ksa>` は `serviceAccount.name` 未指定なら release 由来の fullname。

```yaml
# wif-values.yaml
serviceAccount:
  annotations:
    iam.gke.io/gcp-service-account: <gsa>@<project>.iam.gserviceaccount.com
```

GKE 外で workload identity pool / provider を直接使う場合は、上記 annotation の代わりにその federation 方式に応じた annotation を設定する。GSA とスプレッドシート共有・ADC 経由という前提は変わらない。

## スプレッドシート ID の設定

master / live のスプレッドシート ID と live タブの gid を env で渡す。値の入れ方は 2 通り。

| env | 内容 |
|---|---|
| `MASTER_SHEETS_SPREADSHEET_ID` | master カタログのスプレッドシート ID |
| `MASTER_SHEETS_TAB_GID` | master タブの gid(省略時は 0 = 先頭タブ) |
| `PERFORMER_SHEETS_TAB_GID` | performer タブの gid(省略時は `performer` という名前のタブ) |
| `LIVE_SHEETS_SPREADSHEET_ID` | live ミラーのスプレッドシート ID |
| `LIVE_SHEETS_TAB_GID` | live ミラーのタブ gid |
| `LIVE_SHEETS_ANCHOR_NAME` | live タブ上の名前付き範囲の名前(省略時は 1 行目起点。範囲が無い・行削除済み・列全体指定なら書込失敗) |

### values へ直書きする

ID は機微情報ではないため、values に直接書いてもよい。非空の `sheets.*` だけが env として渡る。

```yaml
# sheets-values.yaml
sheets:
  masterId: "1AbCmasterSpreadsheetId"
  masterTabGid: "123456789"
  performerTabGid: "987654321"
  liveId: "1XyZliveSpreadsheetId"
  liveTabGid: "0"
  liveAnchorName: "live_table_anchor"
```

```bash
helm install marathon charts/falcom-marathon-layouts \
  --namespace marathon --create-namespace \
  -f wif-values.yaml -f sheets-values.yaml
```

### ExternalSecret 経由で注入する

ID を Secret Manager で集中管理したい場合は、`extraObjects` に ExternalSecret を差し込み、同期された Secret を `secret.name` で参照する。`sheets.*` は空のままにし、`secret.envFrom` のキー対応で env へ流す。

参照する Secret は次のキーを持つ必要がある。

| Secret キー | 配線先 env |
|---|---|
| `master-sheets-spreadsheet-id` | `MASTER_SHEETS_SPREADSHEET_ID` |
| `live-sheets-spreadsheet-id` | `LIVE_SHEETS_SPREADSHEET_ID` |
| `live-sheets-tab-gid` | `LIVE_SHEETS_TAB_GID` |

`extraObjects` の文字列要素は chart の context で `tpl` 評価されるため、`{{ include ... }}` が使える。

```yaml
# externalsecret-values.yaml
secret:
  name: marathon-secrets

extraObjects:
  - |
    apiVersion: external-secrets.io/v1
    kind: ExternalSecret
    metadata:
      name: {{ include "falcom-marathon-layouts.fullname" . }}-secrets
      labels:
        {{- include "falcom-marathon-layouts.labels" . | nindent 8 }}
    spec:
      secretStoreRef:
        kind: ClusterSecretStore
        name: secretstore
      refreshInterval: "6h"
      target:
        name: marathon-secrets
        creationPolicy: Owner
      data:
        - secretKey: master-sheets-spreadsheet-id
          remoteRef:
            key: falcom_marathon_master_sheets_spreadsheet_id
        - secretKey: live-sheets-spreadsheet-id
          remoteRef:
            key: falcom_marathon_live_sheets_spreadsheet_id
        - secretKey: live-sheets-tab-gid
          remoteRef:
            key: falcom_marathon_live_sheets_tab_gid
```

```bash
helm install marathon charts/falcom-marathon-layouts \
  --namespace marathon --create-namespace \
  -f wif-values.yaml -f externalsecret-values.yaml
```

ExternalSecret を使わず手動で Secret を作る場合も、上表のキーを持たせて `secret.name` に指定すれば配線される。

## Gateway API での公開

Gateway を chart 内に作るか (`gateway.enabled`)、HTTPRoute を作るか (`httpRoute.enabled`) は独立している。
`gateway.enabled=true` のとき HTTPRoute は chart 内 Gateway を自動参照する。外部の共有 Gateway へ相乗りするときのみ `httpRoute.parentRefs` を指定する。
公開しない場合は両方 `false` のままで Service (ClusterIP) のみとなる。

### 共有 Gateway へ相乗りする

cluster に運用済みの Gateway がある場合は、それを `httpRoute.parentRefs` で参照する。chart 側の Gateway は作らない。

```yaml
# shared-gateway-values.yaml
httpRoute:
  enabled: true
  parentRefs:
    - name: traefik-gateway
      namespace: traefik
  hostnames:
    - layouts.example.com
```

### chart 内に Gateway を作る

専用の Gateway も合わせて作る場合は両方を有効にするだけでよい。HTTPRoute は chart 内 Gateway を自動参照するため `parentRefs` の指定は不要。

```yaml
# own-gateway-values.yaml
gateway:
  enabled: true
  className: traefik
httpRoute:
  enabled: true
  hostnames:
    - layouts.example.com
```

```bash
helm upgrade --install marathon charts/falcom-marathon-layouts \
  --namespace marathon -f own-gateway-values.yaml
```

listener は L4 の受付のみを担い、host / path のルーティングは HTTPRoute が行う。
TLS と証明書は cluster の controller 側設定に従う。

## OCI Always Free Tier での運用

Oracle Cloud の Always Free (ARM Ampere A1) 上の OKE で動かす手順。

1. OKE クラスターを Quick create で作る。ノードプールは Always Free 対象の Ampere A1 (arm64) シェイプを選ぶ。公称枠は 4 OCPU / 24GB だが capacity 枯渇が常態化しており、実取得は 1-2 OCPU / 6-12GB 程度を見込む。
2. kubeconfig を取得する。

   ```bash
   oci ce cluster create-kubeconfig \
     --cluster-id <CLUSTER_OCID> --file ~/.kube/config \
     --region <REGION> --token-version 2.0.0 --kube-endpoint PUBLIC_ENDPOINT
   ```

3. `kubectl get storageclass` で StorageClass を確認し、既定が `oci-bv` でなければ `persistence.storageClassName` を実値に合わせる。
4. 無料枠向けに resources を絞った `values-oracle-free.yaml` を併用してデプロイする。

   ```bash
   helm install marathon charts/falcom-marathon-layouts \
     --namespace marathon --create-namespace \
     -f charts/falcom-marathon-layouts/values-oracle-free.yaml \
     -f my-values.yaml
   ```

Gateway API や External Secrets Operator を使う場合は、それぞれの CRD と controller を別途導入し、`gateway.className` や ExternalSecret の `secretStoreRef` を実値へ合わせる。

## 待機画面 BGM (Spotify Connect)

待機画面へ Spotify の音楽を流す機能。`go-librespot` を同一 Pod の sidecar として動かし、Spotify から受けた音声を raw PCM で FIFO へ書き、bundle の extension が実時間ペースで読んで WebSocket 配信する。graphics 側は配信オリジンが https なら同一オリジンの `wss://<host>/bgm-pcm` へ、http なら `ws://<host>:<pcmWsPort>` へ接続する。

**本番はこの chart による k8s デプロイを使う。`compose.yml` / `compose.bgm.yml` はローカル開発専用。**

`bgm.enabled=true` にすると次が追加される。`false` (既定) のときは追加されない。

- go-librespot sidecar コンテナ (`bgm.image`)
- go-librespot の `config.yml` を持つ ConfigMap と、それを組み立てる initContainer
- Service への `bgm.pcmWsPort` (既定 9091) ポート追加
- HTTPRoute への `/bgm-pcm` PathPrefix ルール (backend は `bgm.pcmWsPort`) ※ `httpRoute.enabled=true` のとき

### 認証情報 (state.json) の用意

go-librespot の Spotify 認証は対話 OAuth で、承認済み credentials は `state.json` に永続化される。この chart は `state.json` を作らない (機微情報のため)。ローカルで一度認証して得た `state.json` を Secret として投入し、`bgm.credentials.existingSecret` で参照する。

1. ローカルで go-librespot を起動して認証する (`compose.bgm.yml` を使うと `bgm/config/state.json` が生成される)。
2. その `state.json` を Secret 化する。

   ```bash
   kubectl --namespace marathon create secret generic marathon-bgm-credentials \
     --from-file=state.json=./bgm/config/state.json
   ```

3. chart で有効化する。

   ```yaml
   # bgm-values.yaml
   bgm:
     enabled: true
     playlistUri: "spotify:playlist:<プレイリストID>"
     credentials:
       existingSecret: marathon-bgm-credentials
   ```

   ```bash
   helm upgrade --install marathon charts/falcom-marathon-layouts \
     --namespace marathon -f bgm-values.yaml
   ```

Secret は read-only でマウントされるため、go-librespot が `state.json` を更新できるよう、initContainer が ConfigMap の `config.yml` と Secret の `state.json` を書込可能な emptyDir (`/config`) へコピーしてから sidecar に渡す。`existingSecret` を空にしたまま有効化すると (初回認証前など)、`state.json` はマウントされず go-librespot は起動時に認証 URL をログへ出す。

### Spotify 連携 (曲一覧・編集)

ダッシュボードからプレイリストの曲一覧を見て、並べ替え・削除・検索追加を行う機能。実行時は再生系 (go-librespot) と独立に動くが、chart 上は `bgm.enabled=true` のときだけ配線される追加オプトインで、`bgm.spotify.clientId` が空のときは連携全体が不起動になる (操作は未設定エラーを返す)。前提は `bgm.enabled=true` と `bgm.playlistUri` (対象プレイリスト) の 2 つで、`bgm.playlistUri` が未設定だと認可は通るが曲一覧・反映の操作が未設定エラーになる。

1. Spotify Developer Dashboard でアプリを登録し、クライアント ID を取得する。
2. 同じアプリの設定に redirect URI として `https://<ホスト名>/spotify/callback` を登録する (`<ホスト名>` は `httpRoute.hostnames` の値)。認可コードの受け口はルート直下の固定パスで、Spotify 側の登録値と完全一致していないと認可が失敗する。
3. クライアント ID を values に入れる。PKCE 認可のため秘密鍵は不要で、ID は公開識別子なので平文で持てる。

   ```yaml
   # bgm-values.yaml (BGM の設定に続けて書く)
   bgm:
     spotify:
       clientId: "<クライアントID>"
   ```

4. デプロイ後、ダッシュボードの BGM パネルから認可する。取得したトークンは data volume (`/opt/nodecg/db`) 上のファイルへ自動で永続するため、Pod 再起動後も接続状態を保つ (`persistence.enabled=true` の既定構成のとき。無効時は Pod 再起動でトークンが失われ再認可が必要)。Secret は不要。

## トラブルシューティング

`helm uninstall` は `volumeClaimTemplates` が作った PVC を削除しない。
不要になったら手動で削除する。

```bash
kubectl --namespace marathon delete pvc -l app.kubernetes.io/instance=marathon
```

BGM の認証エラー時は、ローカルで再認証して得た `state.json` で Secret を再投入する (`kubectl create secret generic ... --from-file=state.json --dry-run=client -o yaml | kubectl apply -f -`)。`/config` は emptyDir で Pod 再起動のたびに Secret から作り直されるため、Pod 上の更新は失われるが、資格情報は長命のため通常は問題にならない。

ローカルでの構成検証。

```bash
helm lint charts/falcom-marathon-layouts
helm template marathon charts/falcom-marathon-layouts \
  --set httpRoute.enabled=true \
  --set 'httpRoute.parentRefs[0].name=traefik-gateway' \
  --set 'httpRoute.parentRefs[0].namespace=traefik' \
  --set 'httpRoute.hostnames[0]=layouts.example.com' \
  --set secret.name=marathon-secrets
```

### Sentry

既定は無効。`sentry.dsn` (サーバー)、`sentry.frontendDsn` (dashboard / graphics)、
`sentry.environment` を Helm values から実行時に渡す。DSN はこのリポジトリに保存しない。
同じイメージの staging / production は environment で分ける。

既存 Secret を使う場合は `sentry.existingSecret.name` を指定する。両 DSN はプレーン値より
Secret を優先し、`dsnKey` (既定 `dsn`) と `frontendDsnKey` (既定 `frontendDsn`) から取得する。
両参照は `optional: true` で、欠けたキーの側は無効になる。ブラウザ用 DSN はクライアントに公開される。
`APP_VERSION` はイメージタグから release として渡す。
例外のみを収集し、トレース・Replay・ログ収集・PII の自動収集は無効。
