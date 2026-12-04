import { describe, expect, it } from 'vitest';

import { InfoBarSettings } from '@/domain/infobar/info-bar-settings';
import { isErr, isOk } from '@/domain/shared/result';

describe('InfoBarSettings', () => {
  describe('create', () => {
    it('parallel モード・複数文言から生成し toSnapshot で属性を取り出せる', () => {
      const result = InfoBarSettings.create(['#マラソン', '寄付先一覧'], 'parallel');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const dto = result.data.toSnapshot();
      expect(dto.items).toEqual(['#マラソン', '寄付先一覧']);
      expect(dto.displayMode).toBe('parallel');
      // parallel 時は rotationIntervalSeconds をキー省略する。
      expect(dto.rotationIntervalSeconds).toBeUndefined();
      expect('rotationIntervalSeconds' in dto).toBe(false);
    });

    it('rotation モード・正の間隔から生成できる', () => {
      const result = InfoBarSettings.create(['a', 'b'], 'rotation', 5);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const dto = result.data.toSnapshot();
      expect(dto.displayMode).toBe('rotation');
      expect(dto.rotationIntervalSeconds).toBe(5);
    });

    it('文言未設定(空配列)でも生成できる(空表示・レイアウトを崩さない)', () => {
      const result = InfoBarSettings.create([], 'parallel');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toSnapshot().items).toEqual([]);
    });

    it('rotation モードで rotationIntervalSeconds が未指定の場合 VALIDATION エラーを返す', () => {
      const result = InfoBarSettings.create(['a'], 'rotation');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('rotation モードで rotationIntervalSeconds が 0 の場合 VALIDATION エラーを返す(正の不変条件)', () => {
      const result = InfoBarSettings.create(['a'], 'rotation', 0);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('rotation モードで rotationIntervalSeconds が負の場合 VALIDATION エラーを返す', () => {
      const result = InfoBarSettings.create(['a'], 'rotation', -3);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('parallel モードでは rotationIntervalSeconds 指定があっても無視し rotationInterval は undefined になる', () => {
      const result = InfoBarSettings.create(['a'], 'parallel', 7);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      // DTO 側でもキー省略になる。
      const dto = result.data.toSnapshot();
      expect(dto.rotationIntervalSeconds).toBeUndefined();
      expect('rotationIntervalSeconds' in dto).toBe(false);
    });
  });
});

describe('文言配列の所有', () => {
  it('入力配列と永続化表現の後続変更を受けない', () => {
    const items = ['案内'];
    const created = InfoBarSettings.create(items, 'parallel');
    if (!isOk(created)) throw new Error('設定の生成に失敗');
    const settings = created.data;
    Reflect.set(items, 0, '書き換え');
    expect(settings.toSnapshot().items).toEqual(['案内']);
    Reflect.set(settings.toSnapshot().items, 0, '永続化表現から書き換え');
    expect(settings.toSnapshot().items).toEqual(['案内']);
  });
});
