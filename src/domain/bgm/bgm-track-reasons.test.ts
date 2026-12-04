import { expect, it } from 'vitest';

import { BgmTrackReasons } from '@/domain/bgm/bgm-track-reasons';

it('入力元の配列と理由を変更しても構築済みの選曲理由を保持する', () => {
  const reason = { trackUri: 'spotify:track:1', reason: '選曲理由' };
  const entries = [reason];
  const reasons = new BgmTrackReasons(entries);
  Reflect.set(reason, 'reason', '別の理由');
  Reflect.set(entries, 'length', 0);
  expect(reasons.toSnapshot()).toEqual([{ trackUri: 'spotify:track:1', reason: '選曲理由' }]);
});
