# NodeCG と Node のバージョンを固定する疎通確認用イメージ。
# why: 長時間稼働の再現性のため Node/NodeCG を本ファイルで一意に固定する。
#   - Node: mise.toml と同じ版の tag を digest pin で固定(tag 再 push に対する supply chain 防御)。
#   - NodeCG: 固定した版の npm 配布の dist を直接起動する。
# tag は完全な版番号で書く(Renovate の minimumReleaseAge を効かせるため。理由は ../../Dockerfile 冒頭)。
FROM node:26.13.1-bookworm-slim@sha256:5df79989ed685e09f0a98019db4cebfb22fb9df1a53c0161664a011f7ff6b0f1

ENV NODE_ENV=production
WORKDIR /opt/nodecg

# NodeCG 本体のみを固定版で導入(bundle 依存はマウントする bundle 側に持つ)。
# why name を付け直す: npm init はディレクトリ名から name を "nodecg" にする。NodeCG 2.8 以降は作業ディレクトリの
# package.json の name が "nodecg" だと本体を直接展開した構成と判定し、テンプレートを node_modules/nodecg ではなく
# 作業ディレクトリから探してダッシュボードが 500 になる。
RUN npm init -y >/dev/null \
 && npm pkg set name=nodecg-host \
 && npm install --omit=dev nodecg@2.8.1 \
 && npm cache clean --force

# NodeCG が探索する作業ディレクトリ(bundle はマウントで供給する)。
RUN mkdir -p bundles cfg logs db assets

# why USER node: 攻撃面縮小のため非 root(uid:1000, node image 同梱)で起動する。
RUN chown -R node:node /opt/nodecg

EXPOSE 9090

# why HEALTHCHECK: NodeCG の HTTP listen 健全性を docker から検知する。
# Node 24 同梱の global fetch を使うため追加依存ゼロ。
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://localhost:9090/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

USER node

# npm 配布の NodeCG エントリ(dist 同梱)を直接起動する。
CMD ["node", "node_modules/nodecg/dist/server/bootstrap.js"]
