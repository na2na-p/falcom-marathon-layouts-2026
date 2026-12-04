import { describe, expect, it, vi } from 'vitest';

import { UpdateInfoBarSettingsUseCase } from '@/application/update-info-bar-settings-use-case';
import type { InfoBarSettings } from '@/domain/infobar/info-bar-settings';
import type { InfoBarSettingsRepository } from '@/domain/repository/info-bar-settings-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';

// InfoBarSettingsRepository のモック実装。save の結果を注入し、呼び出し回数や引数を検証する。
type SaveMock = ReturnType<
  typeof vi.fn<(settings: InfoBarSettings) => Result<void, AppError>>
>;
type MockInfoBarSettingsRepository = InfoBarSettingsRepository & {
  readonly saveMock: SaveMock;
};
const mockRepository = (
  saveResult: Result<void, AppError> = ok(undefined),
): MockInfoBarSettingsRepository => {
  const saveMock: SaveMock = vi.fn(() => saveResult);
  return { save: saveMock, saveMock };
};

// save に最後に渡された設定を DTO 投影で取り出す (状態検証用)。
const lastSavedSnapshot = (
  repo: MockInfoBarSettingsRepository,
): ReturnType<InfoBarSettings['toSnapshot']> | undefined => {
  const calls = repo.saveMock.mock.calls;
  const lastCall = calls[calls.length - 1];
  return lastCall === undefined ? undefined : lastCall[0].toSnapshot();
};

describe('UpdateInfoBarSettingsUseCase', () => {
  describe('replace(items, mode, rotationIntervalSeconds?)', () => {
    describe('正常系', () => {
      it('rotation と正の切替間隔で完全な新状態を構築し save を 1 回だけ呼ぶ', async () => {
        const repo = mockRepository();
        const useCase = new UpdateInfoBarSettingsUseCase({ repository: repo });

        const result = await useCase.replace(['new1', 'new2'], 'rotation', 7);

        expect(isOk(result)).toBe(true);
        expect(repo.saveMock).toHaveBeenCalledTimes(1);
        const saved = lastSavedSnapshot(repo);
        expect(saved?.items).toEqual(['new1', 'new2']);
        expect(saved?.displayMode).toBe('rotation');
        expect(saved?.rotationIntervalSeconds).toBe(7);
      });

      it('parallel では rotationIntervalSeconds 指定を無視し snapshot にキー自体を持たない', async () => {
        const repo = mockRepository();
        const useCase = new UpdateInfoBarSettingsUseCase({ repository: repo });

        const result = await useCase.replace(['a'], 'parallel', 999);

        expect(isOk(result)).toBe(true);
        expect(repo.saveMock).toHaveBeenCalledTimes(1);
        const saved = lastSavedSnapshot(repo);
        expect(saved?.displayMode).toBe('parallel');
        expect(saved !== undefined && 'rotationIntervalSeconds' in saved).toBe(
          false,
        );
      });

      it('空配列も許容し情報バーを空表示状態として保存する', async () => {
        const repo = mockRepository();
        const useCase = new UpdateInfoBarSettingsUseCase({ repository: repo });

        const result = await useCase.replace([], 'parallel');

        expect(isOk(result)).toBe(true);
        const saved = lastSavedSnapshot(repo);
        expect(saved?.items).toEqual([]);
        expect(saved?.displayMode).toBe('parallel');
      });
    });

    describe('検証失敗系 (InfoBarSettings.create 伝播)', () => {
      it('rotation で rotationIntervalSeconds 未指定なら VALIDATION を伝播し save には触れない', async () => {
        const repo = mockRepository();
        const useCase = new UpdateInfoBarSettingsUseCase({ repository: repo });

        const result = await useCase.replace(['x'], 'rotation');

        expect(isOk(result)).toBe(false);
        if (isOk(result)) return;
        expect(result.error.code).toBe('VALIDATION');
        expect(repo.saveMock).not.toHaveBeenCalled();
      });

      it('rotation で rotationIntervalSeconds=0 なら VALIDATION を伝播し save には触れない (Duration 正の不変条件)', async () => {
        const repo = mockRepository();
        const useCase = new UpdateInfoBarSettingsUseCase({ repository: repo });

        const result = await useCase.replace(['x'], 'rotation', 0);

        expect(isOk(result)).toBe(false);
        if (isOk(result)) return;
        expect(result.error.code).toBe('VALIDATION');
        expect(repo.saveMock).not.toHaveBeenCalled();
      });

      it('rotation で rotationIntervalSeconds が負なら VALIDATION を伝播し save には触れない', async () => {
        const repo = mockRepository();
        const useCase = new UpdateInfoBarSettingsUseCase({ repository: repo });

        const result = await useCase.replace(['x'], 'rotation', -3);

        expect(isOk(result)).toBe(false);
        if (isOk(result)) return;
        expect(result.error.code).toBe('VALIDATION');
        expect(repo.saveMock).not.toHaveBeenCalled();
      });
    });

    describe('Repository 失敗系', () => {
      it('save 失敗時は Result.error を伝播する', async () => {
        const saveErr = appError('EXTERNAL', 'Replicant 書込失敗');
        const repo = mockRepository(err(saveErr));
        const useCase = new UpdateInfoBarSettingsUseCase({ repository: repo });

        const result = await useCase.replace(['x'], 'parallel');

        expect(isOk(result)).toBe(false);
        if (isOk(result)) return;
        expect(result.error).toBe(saveErr);
        expect(repo.saveMock).toHaveBeenCalledTimes(1);
      });
    });
  });
});
