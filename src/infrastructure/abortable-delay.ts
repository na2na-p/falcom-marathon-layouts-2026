// リトライ中断後にタイマーが残らず、完了後も signal にリスナーが残らないようにする。
export type AbortableDelay = (
  ms: number,
  signal?: AbortSignal,
) => Promise<void>;

export const delayWithAbort: AbortableDelay = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(id);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const id = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
