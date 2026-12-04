// Spotify のアクセストークン / リフレッシュトークンをローカルファイルへ永続する store。
// Replicant には秘密値を一切載せない(全クライアントへ配信され disk にも残るため)ため、
// トークンは本 store だけが持つ。パスは注入で受け、本番は Replicant と同じ永続 volume 上に置く。
//
// 書込は tmp ファイル + rename の atomic write に固定する(書込中のプロセス停止で
// 半端な JSON を残すと以後の認可情報が読めなくなるため)。ファイルは 0600 で作成する。
// 読込は「無い / 壊れている / 形が違う」を全て未認可(undefined)へ倒し、例外は投げない
// (起動時書き戻しの経路で throw すると extension 全体を巻き込むため)。

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { z } from 'zod';

import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { reportSanitised } from '@/infrastructure/error-reporting/report-sanitised';

// 永続するトークン一式。accessTokenExpiresAt / authorizedAt は ISO 8601。
export type SpotifyTokenSnapshot = {
  readonly accessToken: string;
  readonly accessTokenExpiresAt: string;
  readonly refreshToken: string;
  readonly authorizedAt: string;
};

export type SpotifyTokenStore = {
  // 未認可 / 破損は undefined(throw しない)。
  readonly load: () => Promise<SpotifyTokenSnapshot | undefined>;
  readonly save: (snapshot: SpotifyTokenSnapshot) => Promise<Result<void, AppError>>;
  readonly clear: () => Promise<Result<void, AppError>>;
};

type SpotifyTokenFileSystem = {
  readonly readFile: (path: string) => Promise<string>;
  readonly writeFile: (
    path: string,
    data: string,
    options: { readonly mode: number },
  ) => Promise<void>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly rm: (path: string) => Promise<void>;
  readonly mkdir: (path: string) => Promise<void>;
};

// 所有者のみ読み書き可。トークンは秘密値のため group/other には一切許可しない。
const TOKEN_FILE_MODE = 0o600;

const snapshotSchema = z
  .object({
    accessToken: z.string(),
    accessTokenExpiresAt: z.string(),
    refreshToken: z.string(),
    authorizedAt: z.string(),
  })
  .readonly();

const defaultFileSystem: SpotifyTokenFileSystem = {
  readFile: (path) => readFile(path, 'utf-8'),
  writeFile: (path, data, options) => writeFile(path, data, options),
  rename: (from, to) => rename(from, to),
  rm: (path) => rm(path, { force: true }),
  // 永続 volume の初回起動でディレクトリが未生成でも保存に失敗しないよう recursive で作る。
  mkdir: async (path) => {
    await mkdir(path, { recursive: true });
  },
};

const safeJsonParse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

export const createSpotifyTokenStore = (
  filePath: string,
  deps: ErrorReportingDeps,
): SpotifyTokenStore => {
  const fileSystem = defaultFileSystem;
  // rename 元。同一ディレクトリに置く(別 FS 間 rename は atomic にならないため)。
  const tempPath = `${filePath}.tmp`;

  return {
    load: async (): Promise<SpotifyTokenSnapshot | undefined> => {
      try {
        const parsed = snapshotSchema.safeParse(
          safeJsonParse(await fileSystem.readFile(filePath)),
        );
        return parsed.success ? parsed.data : undefined;
      } catch (cause) {
        if (!(typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === 'ENOENT')) {
          reportSanitised(deps.errorReporter, cause, 'spotify-token-load');
        }
        // ENOENT(未認可)と読取失敗を区別しない: どちらも「使えるトークンが無い」で同じ扱い。
        return undefined;
      }
    },

    save: async (snapshot): Promise<Result<void, AppError>> => {
      try {
        await fileSystem.mkdir(dirname(filePath));
        await fileSystem.writeFile(tempPath, JSON.stringify(snapshot), {
          mode: TOKEN_FILE_MODE,
        });
        await fileSystem.rename(tempPath, filePath);
        return ok(undefined);
      } catch (cause) {
        reportSanitised(deps.errorReporter, cause, 'spotify-token-save');
        // message にトークン値を載せない(cause の内容も呼出側でそのまま画面へ出さない)。
        return err(appError('EXTERNAL', 'Spotify のトークン保存に失敗しました', cause));
      }
    },

    clear: async (): Promise<Result<void, AppError>> => {
      try {
        await fileSystem.rm(filePath);
        return ok(undefined);
      } catch (cause) {
        reportSanitised(deps.errorReporter, cause, 'spotify-token-clear');
        return err(appError('EXTERNAL', 'Spotify のトークン削除に失敗しました', cause));
      }
    },
  };
};
