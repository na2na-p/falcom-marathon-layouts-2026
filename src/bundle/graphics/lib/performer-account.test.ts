import { describe, expect, it } from 'vitest';

import {
  selectPerformerAccountSlots,
} from '@/bundle/graphics/lib/performer-account';

const displayedXHandle = (x: string | undefined): string | undefined =>
  selectPerformerAccountSlots({ x }, new Date(0), 15).slots[0]?.handle;

describe('X の表示ハンドル', () => {
  it('先頭の @ を 1 個だけ除去する', () => {
    expect(displayedXHandle('@handle')).toBe('handle');
  });

  it('prefix も URL も無ければそのままハンドルとして扱う', () => {
    expect(displayedXHandle('handle')).toBe('handle');
  });

  it('x.com の URL を prefix として除去する', () => {
    expect(displayedXHandle('https://x.com/handle')).toBe('handle');
  });

  it('twitter.com の URL を prefix として除去する', () => {
    expect(displayedXHandle('https://twitter.com/handle')).toBe('handle');
  });

  it('www.x.com の URL を prefix として除去する', () => {
    expect(displayedXHandle('https://www.x.com/handle')).toBe('handle');
  });

  it('scheme 無しの URL でもクエリ以降を切断する', () => {
    expect(displayedXHandle('x.com/handle?s=20')).toBe('handle');
  });

  it('prefix の大文字小文字を無視するが、ハンドルは原文のまま保つ', () => {
    expect(displayedXHandle('X.COM/Handle')).toBe('Handle');
  });

  it('空白のみ・undefined・@ のみは空文字にする', () => {
    expect(displayedXHandle('  ')).toBe('');
    expect(displayedXHandle(undefined)).toBe('');
    expect(displayedXHandle('@')).toBe('');
  });

  it('末尾スラッシュの無い x.com の URL(ハンドル無し)は未登録として空文字にする', () => {
    expect(displayedXHandle('https://x.com')).toBe('');
  });

  it('先頭 @ とハンドルの間の空白は trim して除く', () => {
    expect(displayedXHandle('@ handle')).toBe('handle');
  });
});

describe('selectPerformerAccountSlots', () => {
  it('複数配信先と X をシート順に並べ、周期境界で全 id を巡回する', () => {
    const performer = { streamingChannel: 'twitch:aaa,youtube:bbb', x: '@ccc' };
    const ids = [0, 15_000, 30_000, 45_000].map((milliseconds) =>
      selectPerformerAccountSlots(performer, new Date(milliseconds), 15),
    );
    expect(ids[0]?.slots.map((slot) => slot.id)).toEqual([
      'streaming',
      'streaming-2',
      'x',
    ]);
    expect(ids.map((accounts) => accounts.visibleId)).toEqual([
      'streaming',
      'streaming-2',
      'x',
      'streaming',
    ]);
    expect(
      selectPerformerAccountSlots(performer, new Date(999_999), 15).slots.map(
        (slot) => slot.id,
      ),
    ).toEqual(['streaming', 'streaming-2', 'x']);
  });

  it('配信先・X の両方登録済みなら周期 15 秒で visibleId が交互に切り替わる', () => {
    const performer = { streamingChannel: 'twitch:foo', x: '@bar' };
    expect(
      selectPerformerAccountSlots(performer, new Date(0), 15).visibleId,
    ).toBe('streaming');
    expect(
      selectPerformerAccountSlots(performer, new Date(15_000), 15)
        .visibleId,
    ).toBe('x');
    expect(
      selectPerformerAccountSlots(performer, new Date(30_000), 15)
        .visibleId,
    ).toBe('streaming');
  });

  it('両方登録済みなら slots の並びは常に [streaming, x] で時刻に依存しない', () => {
    const performer = { streamingChannel: 'twitch:foo', x: '@bar' };
    const atZero = selectPerformerAccountSlots(performer, new Date(0), 15);
    const atFifteen = selectPerformerAccountSlots(
      performer,
      new Date(15_000),
      15,
    );
    expect(atZero.slots).toHaveLength(2);
    expect(atZero.slots.map((slot) => slot.source)).toEqual(['streaming', 'x']);
    expect(atFifteen.slots.map((slot) => slot.source)).toEqual([
      'streaming',
      'x',
    ]);
  });

  it('配信先のみ登録済みなら slots は 1 件で時刻を動かしても streaming 固定', () => {
    const performer = { streamingChannel: 'twitch:foo', x: undefined };
    expect(selectPerformerAccountSlots(performer, new Date(0), 15).slots).toHaveLength(1);
    expect(
      selectPerformerAccountSlots(performer, new Date(999_999), 15)
        .visibleId,
    ).toBe('streaming');
  });

  it('X のみ登録済みなら slots は 1 件で常に x、platform は x', () => {
    const performer = { streamingChannel: undefined, x: '@bar' };
    const result = selectPerformerAccountSlots(performer, new Date(999_999), 15);
    expect(result.slots).toHaveLength(1);
    expect(result.visibleId).toBe('x');
    expect(result.slots[0]?.platform).toBe('x');
  });

  it('両方未登録なら配信先スロット 1 枚を空ハンドル・platform 未定義で返す', () => {
    const performer = { streamingChannel: undefined, x: undefined };
    const result = selectPerformerAccountSlots(performer, new Date(0), 15);
    expect(result.slots).toEqual([
      { id: 'streaming', source: 'streaming', platform: undefined, handle: '' },
    ]);
    expect(result.visibleId).toBe('streaming');
  });

  it.each([undefined, 0, -5])(
    'rotationIntervalSeconds が %s なら両方登録済みでも streaming 固定',
    (interval) => {
      const performer = { streamingChannel: 'twitch:foo', x: '@bar' };
      expect(selectPerformerAccountSlots(performer, new Date(15_000), 15).visibleId).toBe('x');
      expect(
        selectPerformerAccountSlots(performer, new Date(15_000), interval)
          .visibleId,
      ).toBe('streaming');
    },
  );

  it('同じ now でも周期の設定値が変われば visibleId が変わる(周期がダッシュボード設定どおり位相に効く)', () => {
    const performer = { streamingChannel: 'twitch:foo', x: '@bar' };
    const now = new Date(5_000);
    expect(selectPerformerAccountSlots(performer, now, 5).visibleId).toBe('x');
    expect(selectPerformerAccountSlots(performer, now, 15).visibleId).toBe(
      'streaming',
    );
  });

  it('配信先が prefix 記法ならその platform を、prefix も URL も無ければ platform 未定義にする', () => {
    const withPlatform = selectPerformerAccountSlots(
      { streamingChannel: 'twitch:foo', x: undefined },
      new Date(0),
      15,
    );
    expect(withPlatform.slots[0]?.platform).toBe('twitch');

    const withoutPlatform = selectPerformerAccountSlots(
      { streamingChannel: 'bare', x: undefined },
      new Date(0),
      15,
    );
    expect(withoutPlatform.slots[0]?.platform).toBeUndefined();
  });
});
