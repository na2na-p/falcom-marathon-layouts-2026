export const BGM_PLAYBACK_PROCESSOR_NAME = 'bgm-pcm-player';

type BgmPlaybackMessage = 'reset' | Float32Array<ArrayBuffer>;

export const sendBgmPlaybackMessage = (
  port: { readonly postMessage: MessagePort['postMessage'] },
  message: BgmPlaybackMessage,
): void => {
  port.postMessage(message, message instanceof Float32Array ? [message.buffer] : []);
};

export const readBgmPlaybackMessage = (message: unknown): BgmPlaybackMessage | undefined => {
  if (message === 'reset') return message;
  if (message instanceof Float32Array && message.buffer instanceof ArrayBuffer) {
    return new Float32Array(message.buffer, message.byteOffset, message.length);
  }
  return undefined;
};
