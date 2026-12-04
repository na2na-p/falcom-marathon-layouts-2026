import { useCallback, useRef, useState } from 'react';

import type { MessageTransport } from '@/application/message-operation';
import type { AckState } from '@/bundle/dashboard/lib/ack-state';
import { idleAck, pendingAck, settledAck } from '@/bundle/dashboard/lib/ack-state';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err } from '@/domain/shared/result';

// dashboard の各セクション用 hook。Message を発火しつつ ack 状態を React state へ反映する。
// 関心: 「sendMessage の呼出と最後の ack 結果の保持」に限定する。整形や confirm はセクション側の責務。
//
// 戻り値:
//   - state   : 現在の ack 状態(idle/pending/settled)
//   - send    : payload を引数に Message を発火し ack を待つ非同期関数(Result を返却)
//   - inFlight: ack 待ちの送信が進行中か (連打抑止 / Button の処理中表示用)
// 例外がスローされた場合は INTERNAL でラップした err を返し、state は settled(error) へ遷移する。
// inFlight 中に send を再呼出した場合は ignore して INTERNAL の err Result を即返す。
// (state は変えない・hook 共有の同時 send が走らないようガード)
type AcknowledgedRequest<Request, Response> = {
  readonly state: AckState<Response>;
  readonly send: (payload: Request) => Promise<Result<Response, AppError>>;
  readonly inFlight: boolean;
};

export const useMessageOperation = <Request, Response>(
  transport: MessageTransport,
  operation: {
    readonly name: string;
    readonly send: (transport: MessageTransport, payload: Request) => Promise<Result<Response, AppError>>;
  },
): AcknowledgedRequest<Request, Response> => {
  const sendRequest = useCallback(
    (payload: Request) => operation.send(transport, payload), [operation, transport],
  );
  return useAcknowledgedRequest(sendRequest, operation.name);
};

const useAcknowledgedRequest = <Request, TResponse>(
  sendRequest: (payload: Request) => Promise<Result<TResponse, AppError>>,
  messageName: string,
): AcknowledgedRequest<Request, TResponse> => {
  const [state, setState] = useState<AckState<TResponse>>(idleAck<TResponse>());
  const [inFlight, setInFlight] = useState<boolean>(false);
  // useRef は React が公式に提供する mutation 窓口 (不変原則の例外として明示する)。
  // useState の inFlight だけだと closure に古い値が捕まり、同 tick 内の連打を検出できない。
  const inFlightRef = useRef<boolean>(false);

  const send = useCallback(
    async (payload: Request): Promise<Result<TResponse, AppError>> => {
      if (inFlightRef.current) {
        // 連打抑止: 直前の send がまだ ack を返していないため、本呼出は破棄する。
        // state は前回の pending を保ち、UI 上の表示は変えない。
        return err(
          appError(
            'INTERNAL',
            `${messageName}: 直前の送信が完了していないため無視しました`,
          ),
        );
      }
      // eslint-disable-next-line functional/immutable-data -- React 公式の ref mutation 窓口 (連打抑止フラグ)
      inFlightRef.current = true;
      setInFlight(true);
      setState(pendingAck<TResponse>());
      const wrapped = await safeInvoke(() => sendRequest(payload), messageName);
      setState(settledAck(wrapped));
      // eslint-disable-next-line functional/immutable-data -- React 公式の ref mutation 窓口 (連打抑止フラグ解除)
      inFlightRef.current = false;
      setInFlight(false);
      return wrapped;
    },
    [sendRequest, messageName],
  );

  return { state, send, inFlight };
};

// sendMessage は port 上は Promise<Result> を返す契約だが、実装(NodeCG)側の例外混入に備えて
// INTERNAL の Result にラップする(handler 側 catchInternal と対称な防御)。
const safeInvoke = async <TResponse>(
  sendRequest: () => Promise<Result<TResponse, AppError>>,
  messageName: string,
): Promise<Result<TResponse, AppError>> => {
  try {
    const result = await sendRequest();
    return result;
  } catch (cause) {
    return err(
      appError(
        'INTERNAL',
        `${messageName}: 想定外の例外が発生しました`,
        cause,
      ),
    );
  }
};
