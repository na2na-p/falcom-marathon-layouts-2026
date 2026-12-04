import { describe, expect, it } from 'vitest';

import { InfoBarSettings, type InfoBarSettingsDTO } from '@/domain/infobar/info-bar-settings';
import { isErr, isOk } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { InfoBarSettingsReplicantRepository } from '@/infrastructure/replicant/info-bar-settings-replicant-repository';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

describe('InfoBarSettingsReplicantRepository', () => {
  describe('save', () => {
    it('settings.toSnapshot() を replicant.value に書き込んで成功を返す', () => {
      const replicant: ReplicantValueStore<InfoBarSettingsDTO> = { value: undefined };
      const repo = new InfoBarSettingsReplicantRepository(replicant, NOOP_ERROR_REPORTER);
      const created = InfoBarSettings.create(['x', 'y'], 'parallel');
      if (!isOk(created)) throw new Error('テスト前提崩れ');

      const result = repo.save(created.data);

      expect(isOk(result)).toBe(true);
      expect(replicant.value?.items).toEqual(['x', 'y']);
      expect(replicant.value?.displayMode).toBe('parallel');
    });

    it('replicant.value 代入が例外を投げたとき EXTERNAL でラップする', () => {
      const throwing: ReplicantValueStore<InfoBarSettingsDTO> = Object.defineProperty(
        { value: undefined },
        'value',
        {
          get: () => undefined,
          set: () => {
            throw new Error('schema violation');
          },
        },
      );
      const repo = new InfoBarSettingsReplicantRepository(throwing, NOOP_ERROR_REPORTER);
      const created = InfoBarSettings.create([], 'parallel');
      if (!isOk(created)) throw new Error('テスト前提崩れ');

      const result = repo.save(created.data);

      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('EXTERNAL');
    });
  });
});
