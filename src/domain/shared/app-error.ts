// アプリケーション層を貫くエラー表現の基盤型。
// code は分類(7種)、具体的な失敗内容は message に記述する(内部識別 / log 用)。
// NOT_IMPLEMENTED: 未提供の操作であることを
// 明示する。VALIDATION(入力不正)と区別し、利用側に「機能未提供」を曖昧にしない。
// INVARIANT: 集約の不変条件違反(VALIDATION=単一入力の不正と区別し、集約状態整合性の崩壊を明示)。
// 永続化境界(reconstruct)で at-rest の状態破綻を fail-fast するために用いる。
//
// 表示用テキスト(オペレーター向け平易な日本語 + 次のアクション)は USER_MESSAGES に集約し、
// getUserMessage()/formatInternalDetail() を介して呼び出し側が用途別に取り出す。
// 内部用語(invariant / ensureCurrent / replicant 等)は dashboard には決して出さない。
export type AppErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'EXTERNAL'
  | 'INTERNAL'
  | 'NOT_IMPLEMENTED'
  | 'INVARIANT';

export type AppError = {
  readonly code: AppErrorCode;
  readonly message: string;
  // 原因例外などの付帯情報(型は未知のため unknown で受ける)。
  readonly cause?: unknown;
  // オペレーター向けの具体的な対処文言(内部用語禁止)。code 別の汎用文言では
  // 「原因と次の操作」を案内しきれない場合にだけ発生源で設定し、getUserMessage が優先して返す。
  readonly userHint?: string;
  // 失敗時に呼出側が続けて使う付帯データ(競合時の最新状態など)。cause は原因例外の格納先で
  // log 用途に限るため、ack を越えて dashboard が読む構造化データは本フィールドに載せる。
  // トークン等の秘密値は決して載せない。
  readonly details?: unknown;
};

export const appError = (
  code: AppErrorCode,
  message: string,
  cause?: unknown,
): AppError =>
  // exactOptionalPropertyTypes 下で cause 未指定時にキー自体を持たせない。
  cause === undefined ? { code, message } : { code, message, cause };

// userHint 付きの AppError を生成する専用 factory。既存 appError の呼出契約(引数順)を
// 変えないために分離する。userHint は NodeCG の ack を JSON のまま越えて dashboard に表示される。
export const appErrorWithHint = (
  code: AppErrorCode,
  message: string,
  userHint: string,
): AppError => ({ ...appError(code, message), userHint });

// details 付きの AppError を生成する専用 factory(appErrorWithHint と同方針で引数順を分離する)。
// 競合(CONFLICT)時に「呼出側がそのまま画面へ反映できる最新状態」を同梱するために使う。
export const appErrorWithDetails = (
  code: AppErrorCode,
  message: string,
  details: unknown,
  cause?: unknown,
): AppError => ({ ...appError(code, message, cause), details });

const APP_ERROR_CODES = [
  'VALIDATION',
  'NOT_FOUND',
  'CONFLICT',
  'EXTERNAL',
  'INTERNAL',
  'NOT_IMPLEMENTED',
  'INVARIANT',
] as const satisfies readonly AppErrorCode[];

const isAppErrorCode = (value: unknown): value is AppErrorCode =>
  typeof value === 'string' && APP_ERROR_CODES.some((code) => code === value);

// 型ガード: 未知の値が AppError かを判定する。
export const isAppError = (value: unknown): value is AppError => {
  if (typeof value !== 'object' || value === null) return false;
  if (!('code' in value) || !('message' in value)) return false;
  // userHint は任意だが、存在するなら string でなければ画面表示(getUserMessage)の契約が崩れる。
  if ('userHint' in value && typeof value.userHint !== 'string') return false;
  return isAppErrorCode(value.code) && typeof value.message === 'string';
};

// オペレーター向け user-facing message。
// 方針:
//   - 「何が起きた」と「次に何をすればよいか」を 1 文にまとめる。
//   - 内部用語(invariant / current / ensureCurrent / replicant 等)を一切含めない。
//   - 配信オペレーターが画面のどの操作で復旧できるかを示す(マスタ再取込 = 「変更分だけ追加する」)。
//   - 改善しない場合の連絡先(管理者)を必要なケースで明示する。
const USER_MESSAGES = {
  VALIDATION:
    '入力内容に問題があります。値を確認してから、もう一度操作してください。',
  NOT_FOUND:
    '対象のデータが見つかりませんでした。マスタを再取込 (「変更分だけ追加する」をクリック) してから、もう一度操作してください。',
  CONFLICT:
    '現在の状態と操作が競合しています。画面の最新状態を確認してから、もう一度操作してください。',
  EXTERNAL:
    '外部サービスとの通信に失敗しました。少し待ってから、もう一度操作してください。改善しない場合は管理者に連絡してください。',
  INTERNAL:
    '内部で予期しないエラーが発生しました。画面を再読み込みしてから、もう一度操作してください。改善しない場合は管理者に連絡してください。',
  NOT_IMPLEMENTED:
    'この操作はまだ利用できません。今後のリリースで対応予定です。',
  INVARIANT:
    '進行データの状態が想定外です。マスタを再取込 (「変更分だけ追加する」をクリック) を試してください。改善しない場合は管理者に連絡してください。',
} as const satisfies Readonly<Record<AppErrorCode, string>>;

// dashboard 等の利用者向け UI で表示する平易な日本語メッセージ。
// 発生源が userHint で具体的な対処を案内している場合はそれを優先し、無ければ code 別の汎用文言に倒す。
// 内部 code / message / cause は呼出側で別途 log すること(formatInternalDetail を参照)。
export const getUserMessage = (error: AppError): string =>
  error.userHint ?? USER_MESSAGES[error.code];

// 開発者向け log 用の 1 行表現(code + 元 message を `[CODE] message` の形で返す)。
// dashboard 上に表示するのは getUserMessage の戻り値、log には本関数の戻り値を残す。
export const formatInternalDetail = (error: AppError): string =>
  `[${error.code}] ${error.message}`;
