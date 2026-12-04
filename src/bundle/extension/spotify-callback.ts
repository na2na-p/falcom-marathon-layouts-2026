import type { CompleteSpotifyAuthorizationUseCase } from '@/application/complete-spotify-authorization-use-case';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';

// Spotify の認可コールバック(/spotify/callback)を受ける mount ハンドラ。
// crawler opt-out(crawler-optout.ts)と同じ流儀で、Express 実装型に依存しない構造的最小契約だけを
// port として宣言し、mount への登録(webserver への配線)は wire 側が担う。
//
// 認可の照合: 進行中認可の state と一致するときだけトークン交換を行う。state 不一致の野良アクセス
// (総当たり・古いタブの再読込・crawler)は warn ログのみで、spotifyLink の lastError は書かない
// (配信オペレーターに無関係なエラーを見せないため)。
//
// 応答本文には query の値を一切埋め込まない(反射型スクリプト混入を作らない)。

// mount 経由で渡る Express Request / Response のうち本モジュールが依存する最小契約。
// 交換に使う redirect URI は gateway が認可開始時の値を保持しているため、要求ヘッダは参照しない。
type SpotifyCallbackRequestLike = {
  readonly query: unknown;
};

type SpotifyCallbackResponseLike = {
  readonly status: (code: number) => unknown;
  readonly type: (contentType: string) => unknown;
  readonly send: (body: string) => unknown;
};

export type SpotifyCallbackHandler = (
  req: SpotifyCallbackRequestLike,
  res: SpotifyCallbackResponseLike,
) => void;

type SpotifyCallbackDeps = ErrorReportingDeps & {
  readonly completeSpotifyAuthorizationUseCase: CompleteSpotifyAuthorizationUseCase;
  readonly logger: { readonly warn: (message: string) => void };
};

const SUCCESS_HTML = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>Spotify 連携</title></head><body><h1>接続しました</h1><p>このタブは閉じて OK です。</p></body></html>`;

const FAILURE_HTML = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>Spotify 連携</title></head><body><h1>接続に失敗しました</h1><p>ダッシュボードから再試行してください。</p></body></html>`;

// query は unknown で受ける(Express の型に依存しない)。string 以外は未指定と同じ扱い。
const readStringField = (source: unknown, field: string): string | undefined => {
  if (source === null || typeof source !== 'object') return undefined;
  if (!(field in source)) return undefined;
  const entry = Object.entries(source).find(([key]) => key === field);
  const raw: unknown = entry?.[1];
  return typeof raw === 'string' ? raw : undefined;
};

const respondSuccess = (res: SpotifyCallbackResponseLike): void => {
  res.status(200);
  res.type('text/html');
  res.send(SUCCESS_HTML);
};

const respondFailure = (res: SpotifyCallbackResponseLike): void => {
  res.status(400);
  res.type('text/html');
  res.send(FAILURE_HTML);
};

export const createSpotifyCallbackHandler = (
  deps: SpotifyCallbackDeps,
): SpotifyCallbackHandler => {
  const handle = async (
    req: SpotifyCallbackRequestLike,
    res: SpotifyCallbackResponseLike,
  ): Promise<void> => {
    const completion = deps.completeSpotifyAuthorizationUseCase.execute({
      state: readStringField(req.query, 'state'),
      error: readStringField(req.query, 'error'),
      code: readStringField(req.query, 'code'),
    });
    const completed = typeof completion === 'boolean' ? completion : await completion;
    if (completed) respondSuccess(res);
    else respondFailure(res);
  };

  return (req, res): void => {
    // mount ハンドラは同期戻りが期待されるため、非同期処理は fire-and-forget で走らせる。
    // 想定外例外は warn に潰す(未処理 rejection で NodeCG プロセスを落とさない)。
    // 併せて失敗応答を試みる: 応答を返さないとブラウザのタブが応答待ちでぶら下がるため。
    void handle(req, res).catch((cause: unknown) => {
      reportSafely(deps.errorReporter, cause, 'spotify-callback');
      const message = cause instanceof Error ? cause.message : String(cause);
      deps.logger.warn(`spotify: コールバック処理で想定外例外 ${message}`);
      try {
        respondFailure(res);
      } catch (sendCause) {
        reportSafely(deps.errorReporter, sendCause, 'spotify-callback-response');
        // 応答済み等で送信自体が失敗する場合は warn に留める(ここで throw しても行き先が無い)。
        const sendMessage =
          sendCause instanceof Error ? sendCause.message : String(sendCause);
        deps.logger.warn(
          `spotify: コールバックの失敗応答を返せませんでした ${sendMessage}`,
        );
      }
    });
  };
};
