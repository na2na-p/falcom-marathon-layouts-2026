// NodeCG listenFor の ack コールバックを Result<T, AppError> 形式へ統一する共通ヘルパ。
// NodeCG の Acknowledgement は handled/unhandled の判別共用体で、
// callable な (err, response) のシグネチャを持つ。本プロジェクトは err 第一引数を常に
// null とし、Result そのものを response 第二引数で返す(業務上の失敗も Result.error で表現)。

import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err } from '@/domain/shared/result';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import type { ErrorReporter } from '@/infrastructure/error-reporting/error-reporter';

// NodeCG.Acknowledgement の callable 部分(UnhandledAcknowledgement)に対応する port 型。
// 本 bundle は 1 message=1 handler の前提のため ack は常に unhandled で渡る。
// handled=true(複数 listener で他の handler が ack 済)分岐は不要とし callable のみを契約する。
export type AckLike = (err?: unknown, response?: unknown) => void;

// ack を Result<T, AppError> で返す。ack 未指定は no-op。err 第一引数は常に null・
// Result は response 第二引数で返す(プロジェクト統一規約・dashboard 側は response から Result を読む)。
// handled かどうかは判定しない: 本 bundle は 1 message=1 handler 設計のため ack は常に unhandled で
// 渡される(複数 listener 構成は対象外・@nodecg/types HandledAcknowledgement は到達しない)。
export const respondAck = <T>(
  ack: AckLike | undefined,
  result: Result<T, AppError>,
): void => {
  if (ack === undefined) return;
  ack(null, result);
};

// 同期/非同期の処理中に投げられた例外を INTERNAL でラップした Result.error に変換する
// (例外を投げず Result で返す原則)。UseCase は通常 Result を返すが、
// 想定外の例外(JSON 不正・Replicant 例外伝播等)に備えて handler 全体を囲む。
export const catchInternal = async <T>(
  run: () => Promise<Result<T, AppError>>,
  contextLabel: string,
  errorReporter: ErrorReporter,
): Promise<Result<T, AppError>> => {
  try {
    return await run();
  } catch (cause) {
    reportSafely(errorReporter, cause, contextLabel);
    return err(
      appError(
        'INTERNAL',
        `${contextLabel}: 想定外の例外が発生しました`,
        cause,
      ),
    );
  }
};
