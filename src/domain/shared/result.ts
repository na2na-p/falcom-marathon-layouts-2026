// 操作結果を成功/失敗の判別共用体で表す基盤型(例外を投げず呼び出し側に分岐を強制する)。
// 全層が依存する基盤。
type Ok<T> = { readonly success: true; readonly data: T };
type Err<E> = { readonly success: false; readonly error: E };

export type Result<T, E> = Ok<T> | Err<E>;

export const ok = <T>(data: T): Ok<T> => ({ success: true, data });

export const err = <E>(error: E): Err<E> => ({ success: false, error });

// 型ガード: success を型で絞る(分岐後に data / error へ安全にアクセスできる)。
export const isOk = <T, E>(result: Result<T, E>): result is Ok<T> =>
  result.success;

export const isErr = <T, E>(result: Result<T, E>): result is Err<E> =>
  !result.success;
