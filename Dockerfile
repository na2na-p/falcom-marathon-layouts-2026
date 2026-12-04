# syntax=docker/dockerfile:1.29@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# falcom-marathon-layouts-2026: NodeCG 統合 image。
# 3 stage 構成:
#   1) bundle-build: pnpm で dist/{dashboard,graphics,extension,package.json} を生成
#   2) nodecg-setup: NodeCG 本体を固定版で /opt/nodecg に展開
#   3) runtime: nodecg-setup を継承し、bundle 成果物を NodeCG の bundles 配下へ展開
# 配信者: docker compose -f compose.yml up -d --build → http://localhost:9090/
#
# why digest pin: tag は再 push で同 tag のまま digest が変わりうるため、
# supply chain 完全性のため @sha256:... まで固定する (Docker best practice)。
# why ARG で組み立てない: tag を完全な版番号で FROM に直書きしないと、Renovate が版の更新として
# 扱えず digest 差し替えだけになり、リリース日時が取れないため minimumReleaseAge が効かない。

ARG NODECG_VERSION=2.8.1

# ─── Stage 1: bundle build ───
FROM node:26.13.1-bookworm-slim@sha256:5df79989ed685e09f0a98019db4cebfb22fb9df1a53c0161664a011f7ff6b0f1 AS bundle-build
ENV CI=true
WORKDIR /work
COPY mise.lock scripts/install-pnpm-from-mise-lock.mjs /tmp/pnpm-setup/
RUN node /tmp/pnpm-setup/install-pnpm-from-mise-lock.mjs /tmp/pnpm-setup/mise.lock /opt/pnpm /usr/local/bin/pnpm

# 依存解決を先に行うことで pnpm install のキャッシュを最大化する。
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

# build に必要なソースを投入し dist/ を生成。
COPY . .
RUN pnpm run build

# bundle 起動時に extension が import する prod 依存を別ディレクトリへ展開する。
# tsup は dependencies を external 扱いで残すため bundle dir の node_modules が必要。
# pnpm の symlink ツリーは COPY --from で取り回しにくいので npm で flat install する。
RUN mkdir -p /opt/bundle-deps \
 && cp package.json /opt/bundle-deps/package.json \
 && cd /opt/bundle-deps \
 && npm install --omit=dev --omit=optional --no-audit --no-fund --no-package-lock \
 && npm cache clean --force

# ─── Stage 2: NodeCG setup ───
# why: nodecg-cli の `nodecg setup` 相当をスクリプトレスで再現する
# (npm パッケージ nodecg を local install すれば node_modules/nodecg/ が揃い、
#  bootstrap.js を直接起動できるため CLI は不要)。
FROM node:26.13.1-bookworm-slim@sha256:5df79989ed685e09f0a98019db4cebfb22fb9df1a53c0161664a011f7ff6b0f1 AS nodecg-setup
ARG NODECG_VERSION
ENV NODE_ENV=production
WORKDIR /opt/nodecg

# why name を付け直す: npm init はディレクトリ名から name を "nodecg" にする。NodeCG 2.8 以降は作業ディレクトリの
# package.json の name が "nodecg" だと本体を直接展開した構成と判定し、テンプレートを node_modules/nodecg ではなく
# 作業ディレクトリから探してダッシュボードが 500 になる。
RUN npm init -y >/dev/null \
 && npm pkg set name=nodecg-host \
 && npm install --omit=dev nodecg@${NODECG_VERSION} \
 && npm cache clean --force \
 && mkdir -p bundles cfg db logs assets

# NodeCG の listen 設定を image に焼き込む。host: 0.0.0.0 は compose の port mapping
# (9090:9090) を有効化するために必須 (NodeCG 既定は loopback で外から到達できない)。
# cfg/ は compose mount しない構成 (cfg/ 配下は repo 側で gitignore 済み・db/, logs/ と同じく
# anonymous volume が image 内容で初期化される)。
RUN printf '%s\n' '{' '  "host": "0.0.0.0",' '  "port": 9090' '}' > /opt/nodecg/cfg/nodecg.json

# why USER node: 攻撃面縮小のため非 root (uid:1000, node image 同梱) で起動する。
# /opt/nodecg 配下を node が書き込めるよう所有権を付与しておく
# (runtime stage の COPY --from は --chown=node:node で差し込む)。
RUN chown -R node:node /opt/nodecg

EXPOSE 9090
USER node
# why: dev compose は本 stage を直接使うため、ここで起動コマンドを定義しておく
# (runtime stage はこれを継承するので明示の再宣言は不要だが、可読性のため runtime でも再宣言する)。
CMD ["node", "node_modules/nodecg/dist/server/bootstrap.js"]

# ─── Stage 3: runtime ───
FROM nodecg-setup AS runtime
ARG NODECG_VERSION
LABEL org.opencontainers.image.title="falcom-marathon-layouts-2026" \
      org.opencontainers.image.description="NodeCG ${NODECG_VERSION} + falcom-marathon-layouts-2026 bundle" \
      org.opencontainers.image.source="https://github.com/na2na-p/falcom-marathon-layouts-2026"

# build 済みの bundle 成果物を NodeCG の bundles 配下へ配置。
# dist/{dashboard,graphics,extension,package.json} がそのまま bundle root として機能する。
COPY --from=bundle-build --chown=node:node /work/dist/ /opt/nodecg/bundles/falcom-marathon-layouts-2026/
# bundle-build で flat install した prod 専用 node_modules を bundle 直下へ展開。
# tsup は @googleapis/sheets 等の dependencies を external 扱いで残すため、bundle 側に必須。
COPY --from=bundle-build --chown=node:node /opt/bundle-deps/node_modules /opt/nodecg/bundles/falcom-marathon-layouts-2026/node_modules

EXPOSE 9090
VOLUME ["/opt/nodecg/cfg", "/opt/nodecg/db", "/opt/nodecg/logs"]
WORKDIR /opt/nodecg

# why HEALTHCHECK: NodeCG の HTTP listen 健全性を docker から検知する。
# Node 24 同梱の global fetch を使うため追加依存ゼロ。
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://localhost:9090/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

USER node
CMD ["node", "node_modules/nodecg/dist/server/bootstrap.js"]
