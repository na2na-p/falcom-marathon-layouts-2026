import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';

import {
  CRAWLER_OPTOUT_ROUTES,
} from '@/bundle/extension/crawler-optout';

// mount 経由で渡る Express Response の最小契約(type / send)を満たす mock。
const createMockResponse = (): {
  readonly type: Mock<(contentType: string) => unknown>;
  readonly send: Mock<(body: string) => unknown>;
} => ({
  type: vi.fn<(contentType: string) => unknown>(),
  send: vi.fn<(body: string) => unknown>(),
});

const responseFor = (path: string): ReturnType<typeof createMockResponse> => {
  const route = CRAWLER_OPTOUT_ROUTES.find((candidate) => candidate.path === path);
  const res = createMockResponse();
  route?.handler(undefined, res);
  return res;
};

const responseBody = (path: string): string => {
  const body = responseFor(path).send.mock.calls[0]?.[0];
  if (body === undefined) throw new Error('応答本文がありません');
  return body;
};

describe('crawler-optout', () => {
  describe('robots.txt の内容', () => {
    it('ワイルドカード UA を全パス拒否する', () => {
      const res = responseFor('/robots.txt');
      expect(res.type).toHaveBeenCalledWith('text/plain');
      expect(res.send).toHaveBeenCalledWith(expect.stringContaining('User-agent: *\nDisallow: /'));
    });

    it('列挙した各 UA が個別の拒否エントリを持つ', () => {
      ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User',
        'Google-Extended', 'Google-CloudVertexBot', 'Applebot', 'Applebot-Extended', 'PerplexityBot',
        'Perplexity-User', 'Amazonbot', 'meta-externalagent', 'FacebookBot', 'CCBot', 'Bytespider',
        'DuckAssistBot', 'MistralAI-User', 'cohere-ai', 'AI2Bot', 'Diffbot', 'ImagesiftBot', 'Omgilibot',
        'Timpibot'].forEach((userAgent) => {
        expect(responseBody('/robots.txt')).toContain(`User-agent: ${userAgent}\nDisallow: /`);
      });
    });

    it('Content Signals 拡張行を User-agent: * グループ内(Disallow 行直後)に含む', () => {
      expect(responseBody('/robots.txt')).toContain(
        'User-agent: *\nDisallow: /\nContent-Signal: search=no, ai-input=no, ai-train=no',
      );
    });
  });

  describe('tdmrep.json の内容', () => {
    it('全パス配下を TDM 予約する JSON である', () => {
      const res = responseFor('/.well-known/tdmrep.json');
      expect(res.type).toHaveBeenCalledWith('application/json');
      expect(res.send).toHaveBeenCalledWith('[{"location":"/","tdm-reservation":1}]');
    });

  });

  describe('ai.txt の内容', () => {
    it('全 UA を全パス拒否する', () => {
      const res = responseFor('/ai.txt');
      expect(res.type).toHaveBeenCalledWith('text/plain');
      expect(res.send).toHaveBeenCalledWith('User-Agent: *\nDisallow: /\n');
    });
  });

});
