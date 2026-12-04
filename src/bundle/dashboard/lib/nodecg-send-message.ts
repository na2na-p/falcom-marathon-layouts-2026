import type { MessageTransport } from '@/application/message-operation';
import { isResultStructure } from '@/bundle/dashboard/lib/result-guard';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err } from '@/domain/shared/result';

// NodeCG の sendMessage コールバックを Result<T, AppError> port へ変換するアダプタ。
// 関心: 「(err, response) コールバックを Result の Promise に正規化する」のみ。
// nodecg への直接参照は App.tsx に閉じ込め、本ヘルパは「コールバック関数」port のみを受け取る
// (グローバル nodecg にも @nodecg/types にもテスト時依存しないため)。
//
// 本 bundle の handler は err 第一引数を常に null とし Result そのものを response 第二引数で返す
// (respond.ts と整合)。Result 構造でない値は INTERNAL に倒し、UI で原因を表示できるようにする。
type NodecgSendCallback = (
  err: unknown,
  response: unknown,
) => void;

type NodecgSendInvoker = (
  name: string,
  payload: unknown,
  cb: NodecgSendCallback,
) => void;

export const createNodecgSendMessage =
  (invoke: NodecgSendInvoker): MessageTransport =>
  <TResponse,>(
    name: string,
    payload: unknown,
  ): Promise<Result<TResponse, AppError>> =>
    new Promise((resolve) => {
      invoke(name, payload, (sendErr, response) => {
        if (sendErr !== null && sendErr !== undefined) {
          resolve(
            err(
              appError(
                'INTERNAL',
                `sendMessage(${name}) の伝送が失敗しました`,
                sendErr,
              ),
            ),
          );
          return;
        }
        if (!isResultStructure<TResponse, AppError>(response)) {
          resolve(
            err(
              appError(
                'INTERNAL',
                `sendMessage(${name}) の ack が Result 型ではありません`,
                response,
              ),
            ),
          );
          return;
        }
        resolve(response);
      });
    });
