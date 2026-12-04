export const SECRET_MARKER = 'secretMarker0123456789ABCDEF0123456789';
export const PUBLIC_MESSAGE = '空の軌跡 the 3rd / 走者甲乙 / game-123';

class SecretError extends Error {
  override readonly name = 'Error';
  override readonly message = `${PUBLIC_MESSAGE} Bearer ${SECRET_MARKER}`;
  override readonly cause: Readonly<Error> = new TypeError(
    `接続失敗 Authorization: Bearer ${SECRET_MARKER} Basic ${SECRET_MARKER}`,
  );
  override readonly stack = `Error: ${this.message}\n`
    + `    at render (https://example.invalid/app.js?code=${SECRET_MARKER}#fragment:1:2)`;
}

export const createSecretError = (): SecretError => new SecretError();

export const secretEventData = {
  message: `${PUBLIC_MESSAGE} https://example.invalid/callback?code=${SECRET_MARKER}#fragment`,
  extra: { payload: SECRET_MARKER },
  user: { id: SECRET_MARKER },
  request: { url: `https://example.invalid/?code=${SECRET_MARKER}` },
  breadcrumbs: [{ message: SECRET_MARKER }],
  contexts: {
    diagnostic: {
      abs_path: `app.js?code=${SECRET_MARKER}#fragment`,
      url: `/callback?code=${SECRET_MARKER}#fragment`, token: SECRET_MARKER,
    },
  },
};
