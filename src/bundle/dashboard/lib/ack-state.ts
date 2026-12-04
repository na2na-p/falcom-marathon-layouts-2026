import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

// dashboard の各セクションが「最後に発火した Message の ack 状態」を保持する共通型。
// idle: まだ操作していない / pending: 送信中 / settled: ack を受領した(成否は data の Result で判別)。
// 同型を 1 箇所で定義し、AckBanner 等の表示コンポーネントから共通の判別子で分岐できるようにする。
export type AckState<TResponse> =
  | { readonly kind: 'idle' }
  | { readonly kind: 'pending' }
  | {
      readonly kind: 'settled';
      readonly result: Result<TResponse, AppError>;
    };

export const idleAck = <TResponse>(): AckState<TResponse> => ({ kind: 'idle' });
export const pendingAck = <TResponse>(): AckState<TResponse> => ({
  kind: 'pending',
});
export const settledAck = <TResponse>(
  result: Result<TResponse, AppError>,
): AckState<TResponse> => ({ kind: 'settled', result });
