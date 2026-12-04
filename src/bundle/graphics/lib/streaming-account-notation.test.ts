import { describe, expect, it } from 'vitest';

import { parseStreamingChannels } from '@/bundle/graphics/lib/streaming-account-notation';

describe('単一の配信先の表示', () => {
  it('platform:handle 記法をプラットフォームとハンドルに分ける', () => {
    expect(parseStreamingChannels('twitch:dummyabc')).toEqual([{
      platform: 'twitch',
      handle: 'dummyabc',
    }]);
    expect(parseStreamingChannels('youtube:だみー-架空ゲームクリア済')).toEqual([{
      platform: 'youtube',
      handle: 'だみー-架空ゲームクリア済',
    }]);
    expect(parseStreamingChannels('nicovideo:000000')).toEqual([{
      platform: 'nicovideo',
      handle: '000000',
    }]);
  });

  it('prefix の大文字小文字・前後の空白・先頭の @ を吸収する', () => {
    expect(parseStreamingChannels('  YouTube : @DummyName_Abc  ')).toEqual([{
      platform: 'youtube',
      handle: 'DummyName_Abc',
    }]);
  });

  it('旧データの Twitch URL は twitch と解釈してハンドルに正規化する', () => {
    expect(parseStreamingChannels('https://www.twitch.tv/dummy_streamer/')).toEqual([{
      platform: 'twitch',
      handle: 'dummy_streamer',
    }]);
    expect(parseStreamingChannels('twitch.tv/dummy_streamer?ref=abc')).toEqual([{
      platform: 'twitch',
      handle: 'dummy_streamer',
    }]);
  });

  it('prefix も URL も無い値はプラットフォーム不明のハンドルとして扱う', () => {
    expect(parseStreamingChannels('@dummy_streamer')).toEqual([{
      platform: undefined,
      handle: 'dummy_streamer',
    }]);
  });

  it('未対応の prefix はプラットフォーム不明にし、ハンドルだけ残す', () => {
    expect(parseStreamingChannels('kick:someone')).toEqual([{
      platform: undefined,
      handle: 'kick:someone',
    }]);
  });

  it('未登録・空文字は空ハンドルにする', () => {
    expect(parseStreamingChannels(undefined)).toEqual([]);
    expect(parseStreamingChannels('   ')).toEqual([]);
  });

  it('prefix 記法でもハンドルが空ならプラットフォーム未確定にする', () => {
    expect(parseStreamingChannels('twitch:')).toEqual([]);
    expect(parseStreamingChannels('youtube: ')).toEqual([]);
    expect(parseStreamingChannels('nicovideo:@')).toEqual([]);
  });

  it('Twitch URL 形式でもハンドルが空ならプラットフォーム未確定にする', () => {
    expect(parseStreamingChannels('twitch.tv/')).toEqual([]);
    expect(parseStreamingChannels('https://www.twitch.tv/')).toEqual([]);
  });
});

describe('parseStreamingChannels', () => {
  it('既存の単一値を 1 件の配列として解釈する', () => {
    expect(parseStreamingChannels('twitch:aaa')).toEqual([
      { platform: 'twitch', handle: 'aaa' },
    ]);
    expect(parseStreamingChannels('   ')).toEqual([]);
    expect(parseStreamingChannels('twitch:')).toEqual([]);
  });

  it('既知 prefix の配信先をシート順に分割する', () => {
    expect(parseStreamingChannels('twitch:aaa,youtube:bbb,nicovideo:ccc')).toEqual([
      { platform: 'twitch', handle: 'aaa' },
      { platform: 'youtube', handle: 'bbb' },
      { platform: 'nicovideo', handle: 'ccc' },
    ]);
  });

  it('全角区切り・空白・末尾区切り・空要素を扱う', () => {
    expect(parseStreamingChannels('twitch:aaa， youtube:bbb、 nicovideo:ccc')).toHaveLength(3);
    expect(parseStreamingChannels('twitch:aaa,')).toEqual([
      { platform: 'twitch', handle: 'aaa' },
    ]);
    expect(parseStreamingChannels('twitch:aaa,,youtube:bbb')).toEqual([
      { platform: 'twitch', handle: 'aaa' },
      { platform: 'youtube', handle: 'bbb' },
    ]);
  });

  it('連続する末尾区切りをすべて取り除く', () => {
    expect(parseStreamingChannels('twitch:aaa,,,youtube:bbb')).toEqual([
      { platform: 'twitch', handle: 'aaa' },
      { platform: 'youtube', handle: 'bbb' },
    ]);
    expect(parseStreamingChannels('twitch:aaa,,,')).toEqual([
      { platform: 'twitch', handle: 'aaa' },
    ]);
    expect(parseStreamingChannels('twitch:aaa, 、 ，')).toEqual([
      { platform: 'twitch', handle: 'aaa' },
    ]);
  });

  it('YouTube 表示名の区切り文字はハンドルに残す', () => {
    expect(parseStreamingChannels('youtube:A、B')).toEqual([
      { platform: 'youtube', handle: 'A、B' },
    ]);
    expect(parseStreamingChannels('youtube:A,B')).toEqual([
      { platform: 'youtube', handle: 'A,B' },
    ]);
  });

  it('Twitch URL をリストの両端で解釈する', () => {
    expect(parseStreamingChannels('twitch.tv/foo,youtube:bar')).toEqual([
      { platform: 'twitch', handle: 'foo' },
      { platform: 'youtube', handle: 'bar' },
    ]);
    expect(parseStreamingChannels('youtube:bar,https://twitch.tv/foo')).toEqual([
      { platform: 'youtube', handle: 'bar' },
      { platform: 'twitch', handle: 'foo' },
    ]);
  });

  it('重複を除き、旧形式の生ハンドルを保持する', () => {
    expect(parseStreamingChannels('bare,bare')).toEqual([
      { platform: undefined, handle: 'bare,bare' },
    ]);
    expect(parseStreamingChannels('twitch:aaa,youtube:bbb,twitch:aaa')).toEqual([
      { platform: 'twitch', handle: 'aaa' },
      { platform: 'youtube', handle: 'bbb' },
    ]);
  });
});
