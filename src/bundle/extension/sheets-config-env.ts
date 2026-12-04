// Sheets 接続設定を環境変数から読む。値の解釈(空文字は未設定・gid は非負整数のみ)を
// ここに閉じ、呼出側が Number() を直書きしないようにする。
// chart は空文字の values を「env を出さない」扱いにするため、env 側でも空文字を未設定と揃える。

type SheetsConfig = {
  readonly masterSpreadsheetId?: string;
  // マスタtab の gid(未指定は reader 既定の 0)。本番シートのようにマスタが先頭タブでない場合に指定する。
  readonly masterTabGid?: number;
  // performer tab の gid(未指定は 'performer' という名前のタブ)。
  readonly performerTabGid?: number;
  readonly liveSpreadsheetId?: string;
  readonly liveTabGid?: number;
  readonly liveAnchorRangeName?: string;
};

// gid 文字列の解釈結果。「未設定」と「誤設定」を区別して返し、未設定の判定をここ 1 か所に閉じる
// (呼出側は kind で分岐するだけで、空文字の再判定をしない)。
type ParsedTabGid =
  | { readonly kind: 'unset' }
  | { readonly kind: 'invalid'; readonly raw: string }
  | { readonly kind: 'value'; readonly gid: number };

// 空文字・空白のみ・未定義は未設定。非負整数以外(小数・NaN・負数)は誤設定として区別し、
// gid=NaN のような無意味な照合に進ませない(Number('') === 0 で gid 0 を静かに読む事故を防ぐ)。
const parseTabGid = (value: string | undefined): ParsedTabGid => {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') return { kind: 'unset' };
  if (!/^\d+$/.test(trimmed)) return { kind: 'invalid', raw: value ?? '' };
  return { kind: 'value', gid: Number(trimmed) };
};

// 空文字は未設定。ID は Sheets 側の任意文字列のため形式検査はしない。
const parseId = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? undefined : trimmed;
};

// 値はあるのに解釈できなかった gid の通知先。未設定に倒すだけだと誤設定が既定タブの無言読取に化けて
// 運用者が気づけないため、呼出側(NodeCG logger)へ変数名と生の値を渡す。
type InvalidTabGidHandler = (envName: string, raw: string) => void;

const noopInvalid: InvalidTabGidHandler = () => undefined;

// 未設定は黙って undefined。誤設定だけ onInvalid に通知して undefined(既定へ倒す)。
const readTabGid = (
  env: Readonly<Record<string, string | undefined>>,
  envName: string,
  onInvalid: InvalidTabGidHandler,
): number | undefined => {
  const parsed = parseTabGid(env[envName]);
  switch (parsed.kind) {
    case 'value':
      return parsed.gid;
    case 'invalid':
      onInvalid(envName, parsed.raw);
      return undefined;
    case 'unset':
      return undefined;
  }
};

export const readSheetsConfigFromEnv = (
  env: Readonly<Record<string, string | undefined>> = process.env,
  onInvalidTabGid: InvalidTabGidHandler = noopInvalid,
): SheetsConfig => {
  const masterId = parseId(env['MASTER_SHEETS_SPREADSHEET_ID']);
  const masterGid = readTabGid(env, 'MASTER_SHEETS_TAB_GID', onInvalidTabGid);
  const performerGid = readTabGid(
    env,
    'PERFORMER_SHEETS_TAB_GID',
    onInvalidTabGid,
  );
  const liveId = parseId(env['LIVE_SHEETS_SPREADSHEET_ID']);
  const liveGid = readTabGid(env, 'LIVE_SHEETS_TAB_GID', onInvalidTabGid);
  const liveAnchorRangeName = parseId(env['LIVE_SHEETS_ANCHOR_NAME']);
  // exactOptionalPropertyTypes 下では未設定のキー自体を持たせない。
  return {
    ...(masterId !== undefined ? { masterSpreadsheetId: masterId } : {}),
    ...(masterGid !== undefined ? { masterTabGid: masterGid } : {}),
    ...(performerGid !== undefined ? { performerTabGid: performerGid } : {}),
    ...(liveId !== undefined ? { liveSpreadsheetId: liveId } : {}),
    ...(liveGid !== undefined ? { liveTabGid: liveGid } : {}),
    ...(liveAnchorRangeName !== undefined ? { liveAnchorRangeName } : {}),
  };
};
