import { describe, expect, it, vi } from 'vitest';

import { UpdateInfoBarSettingsUseCase } from '@/application/update-info-bar-settings-use-case';
import { createInfoBarSetHandler } from '@/bundle/extension/handlers/infobar';
import {
  createAckMock,
  readAckResult
} from '@/bundle/extension/test-helpers';
import type {
  InfoBarSettings,
  InfoBarSettingsDTO,
} from '@/domain/infobar/info-bar-settings';
import type { InfoBarSettingsRepository } from '@/domain/repository/info-bar-settings-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, isOk, ok } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';

// 実 UseCase に注入する fake repository。save された集約を記録し、
// 検証失敗時に部分反映が起きないこと(save 未呼出)を回数と snapshot 内容で検証する。
type SaveMock = ReturnType<
  typeof vi.fn<(settings: InfoBarSettings) => Result<void, AppError>>
>;
type FakeInfoBarSettingsRepository = InfoBarSettingsRepository & {
  readonly saveMock: SaveMock;
};
const fakeRepository = (
  saveResult: Result<void, AppError> = ok(undefined),
): FakeInfoBarSettingsRepository => {
  const saveMock: SaveMock = vi.fn(() => saveResult);
  return { save: saveMock, saveMock };
};

// save に渡された集約を DTO 投影で取り出す(状態検証用)。
const savedSnapshots = (
  repo: FakeInfoBarSettingsRepository,
): readonly InfoBarSettingsDTO[] =>
  repo.saveMock.mock.calls.map(([settings]) => settings.toSnapshot());

const setupHandler = (
  repo: FakeInfoBarSettingsRepository,
): ReturnType<typeof createInfoBarSetHandler> =>
  createInfoBarSetHandler({
    errorReporter: NOOP_ERROR_REPORTER,
    updateInfoBarSettingsUseCase: new UpdateInfoBarSettingsUseCase({
      repository: repo,
    }),
  });

describe('createInfoBarSetHandler', () => {
  describe('全置換アトミック適用(回帰 lock-in)', () => {
    it('rotation 指定で rotationIntervalSeconds 欠落なら ack が VALIDATION エラーになり save は一度も呼ばれない', async () => {
      const repo = fakeRepository();
      const handler = setupHandler(repo);
      const { ack, spy } = createAckMock();

      await handler({ mode: 'rotation', items: ['更新後の告知'] }, ack);

      const result = readAckResult(spy);
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) throw new Error('unreachable');
      expect(result.error.code).toBe('VALIDATION');
      expect(repo.saveMock).not.toHaveBeenCalled();
    });
  });

  describe('正常系', () => {
    it('rotation と正の切替間隔なら save 1 回で items/mode/interval の完全な新状態を保存し ack=Result.ok({applied:true}) を返す', async () => {
      const repo = fakeRepository();
      const handler = setupHandler(repo);
      const { ack, spy } = createAckMock();

      await handler(
        { mode: 'rotation', items: ['a', 'b'], rotationIntervalSeconds: 5 },
        ack,
      );

      expect(repo.saveMock).toHaveBeenCalledTimes(1);
      expect(savedSnapshots(repo)).toEqual([
        { items: ['a', 'b'], displayMode: 'rotation', rotationIntervalSeconds: 5 },
      ]);
      const result = readAckResult(spy);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) throw new Error('unreachable');
      expect(result.data).toEqual({ applied: true });
    });

    it('parallel 指定では rotationIntervalSeconds を無視して保存し snapshot にキー自体を持たない', async () => {
      const repo = fakeRepository();
      const handler = setupHandler(repo);
      const { ack, spy } = createAckMock();

      await handler(
        { mode: 'parallel', items: ['x'], rotationIntervalSeconds: 999 },
        ack,
      );

      expect(repo.saveMock).toHaveBeenCalledTimes(1);
      const [saved] = savedSnapshots(repo);
      expect(saved).toBeDefined();
      if (saved === undefined) throw new Error('unreachable');
      expect(saved).toEqual({ items: ['x'], displayMode: 'parallel' });
      expect('rotationIntervalSeconds' in saved).toBe(false);
      const result = readAckResult(spy);
      expect(isOk(result)).toBe(true);
    });
  });

  describe('payload バリデーション', () => {
    it('mode が InfoBarDisplayMode 列挙外なら VALIDATION で弾き save は呼ばない', async () => {
      const repo = fakeRepository();
      const handler = setupHandler(repo);
      const { ack, spy } = createAckMock();

      await handler({ mode: 'unknown-mode', items: [] }, ack);

      expect(repo.saveMock).not.toHaveBeenCalled();
      const result = readAckResult(spy);
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) throw new Error('unreachable');
      expect(result.error.code).toBe('VALIDATION');
    });
  });

  describe('Repository 失敗系', () => {
    it('save が失敗したら Result.error を ack へそのまま伝播する', async () => {
      const repo = fakeRepository(err(appError('EXTERNAL', 'Replicant 書込失敗')));
      const handler = setupHandler(repo);
      const { ack, spy } = createAckMock();

      await handler({ mode: 'parallel', items: [] }, ack);

      const result = readAckResult(spy);
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) throw new Error('unreachable');
      expect(result.error.code).toBe('EXTERNAL');
    });
  });
});
