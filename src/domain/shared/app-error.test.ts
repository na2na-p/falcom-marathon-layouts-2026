import { describe, expect, it } from 'vitest';

import type { AppErrorCode } from '@/domain/shared/app-error';
import {
  appError,
  appErrorWithHint,
  formatInternalDetail,
  getUserMessage,
  isAppError,
} from '@/domain/shared/app-error';

const ALL_CODES: readonly AppErrorCode[] = [
  'VALIDATION',
  'NOT_FOUND',
  'CONFLICT',
  'EXTERNAL',
  'INTERNAL',
  'NOT_IMPLEMENTED',
  'INVARIANT',
];

// 画面表示メッセージに混入してはいけない内部用語。
// 取り扱う配信オペレーターは内部 API / 集約名 / DDD 用語に触れないため、これらが leak すると
// 「次に何をすればよいか」が伝わらなくなる。
const INTERNAL_JARGON: readonly string[] = [
  'invariant',
  'INVARIANT',
  'ensureCurrent',
  'current',
  'scheduled',
  'replicant',
  'Replicant',
  'reconstruct',
  'AppError',
  'VALIDATION',
  'NOT_FOUND',
  'CONFLICT',
  'EXTERNAL',
  'NOT_IMPLEMENTED',
];

describe('AppError', () => {
  describe('appError', () => {
    it('全 7 種の code を表現でき message に具体内容を保持する', () => {
      ALL_CODES.forEach((code) => {
        const error = appError(code, `${code} の具体的な失敗`);
        expect(error.code).toBe(code);
        expect(error.message).toContain(code);
      });
    });

    it('cause 未指定時は cause キーを持たない', () => {
      const error = appError('INTERNAL', '内部エラー');
      expect('cause' in error).toBe(false);
    });

    it('cause 指定時は原因を保持する', () => {
      const cause = new Error('原因');
      const error = appError('EXTERNAL', '外部エラー', cause);
      expect(error.cause).toBe(cause);
    });
  });

  describe('isAppError', () => {
    it('正しい AppError を true と判定する', () => {
      expect(isAppError(appError('VALIDATION', '検証エラー'))).toBe(true);
    });

    it('AppError でない値を false と判定する', () => {
      expect(isAppError(null)).toBe(false);
      expect(isAppError(undefined)).toBe(false);
      expect(isAppError('VALIDATION')).toBe(false);
      expect(isAppError({})).toBe(false);
      expect(isAppError({ code: 'UNKNOWN', message: 'x' })).toBe(false);
      expect(isAppError({ code: 'VALIDATION' })).toBe(false);
      expect(isAppError({ code: 'VALIDATION', message: 123 })).toBe(false);
    });
  });

  describe('getUserMessage', () => {
    it.each(ALL_CODES)(
      'code=%s に対しオペレーター向け文言を返す(空文字を返さない)',
      (code) => {
        const message = getUserMessage(appError(code, 'whatever'));
        expect(message.length).toBeGreaterThan(0);
      },
    );

    it.each(ALL_CODES)(
      'code=%s の user message に内部用語が含まれない',
      (code) => {
        const message = getUserMessage(appError(code, 'whatever'));
        INTERNAL_JARGON.forEach((token) => {
          expect(
            message.includes(token),
            `code=${code} の user message が "${token}" を含んでいる: "${message}"`,
          ).toBe(false);
        });
      },
    );

    it('INVARIANT は「マスタを再取込」の復旧手順を示す', () => {
      const message = getUserMessage(appError('INVARIANT', 'x'));
      expect(message).toContain('マスタを再取込');
      expect(message).toContain('変更分だけ追加する');
    });

    it('NOT_FOUND は「マスタを再取込」の復旧手順を示す', () => {
      const message = getUserMessage(appError('NOT_FOUND', 'x'));
      expect(message).toContain('マスタを再取込');
    });

    it('EXTERNAL / INTERNAL は管理者への連絡を示す', () => {
      expect(getUserMessage(appError('EXTERNAL', 'x'))).toContain(
        '管理者に連絡',
      );
      expect(getUserMessage(appError('INTERNAL', 'x'))).toContain(
        '管理者に連絡',
      );
    });

    it('元の message 値に影響されない(内部 message は user message に混入しない)', () => {
      const a = getUserMessage(appError('VALIDATION', 'X'));
      const b = getUserMessage(appError('VALIDATION', 'まったく別の内部詳細'));
      expect(a).toBe(b);
    });
  });

  describe('appErrorWithHint / userHint', () => {
    it('userHint 付きで生成でき getUserMessage は汎用文言より userHint を優先して返す', () => {
      const error = appErrorWithHint(
        'CONFLICT',
        '内部詳細メッセージ',
        '走者が計測中のため進行を変更できません。',
      );
      expect(error.userHint).toBe('走者が計測中のため進行を変更できません。');
      expect(getUserMessage(error)).toBe(
        '走者が計測中のため進行を変更できません。',
      );
    });

    it('userHint 無しの CONFLICT は汎用文言を返す', () => {
      expect(getUserMessage(appError('CONFLICT', 'x'))).toBe(
        '現在の状態と操作が競合しています。画面の最新状態を確認してから、もう一度操作してください。',
      );
    });

    it('appError で生成した場合は userHint キー自体を持たない', () => {
      expect('userHint' in appError('CONFLICT', 'x')).toBe(false);
    });

    it('isAppError は userHint 付きを受理し string 以外の userHint を拒否する', () => {
      expect(isAppError(appErrorWithHint('CONFLICT', 'x', 'ヒント'))).toBe(
        true,
      );
      expect(
        isAppError({ code: 'CONFLICT', message: 'x', userHint: 123 }),
      ).toBe(false);
    });
  });

  describe('formatInternalDetail', () => {
    it('[CODE] message 形式の 1 行表現を返す(log 用)', () => {
      const detail = formatInternalDetail(
        appError('INVARIANT', 'entries 0 件'),
      );
      expect(detail).toBe('[INVARIANT] entries 0 件');
    });
  });
});
