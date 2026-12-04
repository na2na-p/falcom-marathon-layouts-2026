// crawler / AI エージェント opt-out シグナルの配信コンテンツと Express ハンドラ生成。
// 本 bundle は配信オペレーション用の内部ツールであり、検索 index も AI 学習/検索/生成利用も不要。
// robots.txt を尊重する行儀の良い crawler を確実に排除するため、宣言系シグナルを最大限並べる
// (robots.txt を無視する bot は本モジュールの対象外・残余リスクとして許容)。
// mount への登録(webserver への配線)は関心が異なるため本モジュールには含めず index.ts が担う。

// mount 経由で渡る Express Response のうち本モジュールが依存する最小契約。
// 実 Response はこの構造的部分型を満たすため、ハンドラは Express 実装型に依存しない。
type CrawlerOptoutResponseLike = {
  readonly type: (contentType: string) => unknown;
  readonly send: (body: string) => unknown;
};

// mount に登録する薄い Express ハンドラ。req は参照しないため unknown で受ける。
type CrawlerOptoutHandler = (
  req: unknown,
  res: CrawlerOptoutResponseLike,
) => void;

// robots.txt を尊重する検索/AI crawler を UA 単位で明示 opt-out するトークン群。
// ワイルドカード(User-agent: *)に加え主要 bot を個別列挙して宣言シグナルを最大化する。
const OPT_OUT_USER_AGENTS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'Google-Extended',
  'Google-CloudVertexBot',
  'Applebot',
  'Applebot-Extended',
  'PerplexityBot',
  'Perplexity-User',
  'Amazonbot',
  'meta-externalagent',
  'FacebookBot',
  'CCBot',
  'Bytespider',
  'DuckAssistBot',
  'MistralAI-User',
  'cohere-ai',
  'AI2Bot',
  'Diffbot',
  'ImagesiftBot',
  'Omgilibot',
  'Timpibot',
] as const satisfies readonly string[];

// 1 UA の全パス拒否ブロック(User-agent 行 + Disallow 行)。
const buildUserAgentBlock = (userAgent: string): string =>
  `User-agent: ${userAgent}\nDisallow: /`;

// Content Signals 拡張。検索・AI 入力・AI 学習のいずれも不可を宣言する。
const CONTENT_SIGNAL = 'Content-Signal: search=no, ai-input=no, ai-train=no';

// robots.txt 本文。ワイルドカードブロック → 列挙 UA ブロック群の順。
// Content Signals 行は User-agent グループに帰属するため、`User-agent: *` の Disallow 行直後
// (同一グループ内)に置く。孤立行として末尾に置くとどのグループにも帰属せず無効になりうる。
const ROBOTS_TXT = `${[
  `${buildUserAgentBlock('*')}\n${CONTENT_SIGNAL}`,
  ...OPT_OUT_USER_AGENTS.map(buildUserAgentBlock),
].join('\n\n')}\n`;

// TDM Reservation Protocol (tdmrep.json)。全パス配下を予約し text/data mining を拒否する。
const TDM_REP_JSON = JSON.stringify([
  { location: '/', 'tdm-reservation': 1 },
]);

// ai.txt (Spawning 形式)。全 UA に対して全パス配下の AI 利用を拒否する。
const AI_TXT = 'User-Agent: *\nDisallow: /\n';

// 配信する 1 経路の定義。path・content-type・body を 1 単位にまとめてカプセル化する。
type CrawlerOptoutResource = {
  readonly path: string;
  readonly contentType: string;
  readonly body: string;
};

// 配信する 3 リソース。robots.txt / tdmrep.json / ai.txt をそれぞれ固定内容で常時配信する。
const RESOURCES = [
  { path: '/robots.txt', contentType: 'text/plain', body: ROBOTS_TXT },
  {
    path: '/.well-known/tdmrep.json',
    contentType: 'application/json',
    body: TDM_REP_JSON,
  },
  { path: '/ai.txt', contentType: 'text/plain', body: AI_TXT },
] as const satisfies readonly CrawlerOptoutResource[];

// リソース定義から content-type を設定して body を返す薄いハンドラを生成する。
const createCrawlerOptoutHandler =
  (resource: CrawlerOptoutResource): CrawlerOptoutHandler =>
  (_req, res) => {
    res.type(resource.contentType);
    res.send(resource.body);
  };

// mount に登録する 1 経路(path とハンドラ)。
type CrawlerOptoutRoute = {
  readonly path: string;
  readonly handler: CrawlerOptoutHandler;
};

// index.ts が nodecg.mount へ順に登録する全経路。
export const CRAWLER_OPTOUT_ROUTES: readonly CrawlerOptoutRoute[] =
  RESOURCES.map((resource) => ({
    path: resource.path,
    handler: createCrawlerOptoutHandler(resource),
  }));
