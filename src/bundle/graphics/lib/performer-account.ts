import type { AccountPlatform } from '@/bundle/graphics/lib/account-platform';
import { computeRotationIndex } from '@/bundle/graphics/lib/rotating-content-display';
import { parseStreamingChannels } from '@/bundle/graphics/lib/streaming-account-notation';

type AccountSource = 'streaming' | 'x';

type PerformerAccountSlot = {
  readonly id: string;
  readonly source: AccountSource;
  // アイコンを描かない(プラットフォーム不明・旧データの生ハンドル等)なら undefined。
  readonly platform: AccountPlatform | undefined;
  readonly handle: string;
};

export type PerformerAccountSlots = {
  // 描画順。常に [配信先, 配信先, ..., X] の順で、時刻に依存しない(交互表示で DOM 順序が変わると
  // React が要素を作り替え、クロスフェードの transition が走らなくなるため)。必ず 1 件以上。
  readonly slots: readonly PerformerAccountSlot[];
  readonly visibleId: string;
};

// 末尾を `(?:\/|$)` にして、`https://x.com/handle` のようなパス付きだけでなく
// `https://x.com`(末尾スラッシュ無し・ハンドル無し)も prefix として認識できるようにする。
// 後者はハンドル部分が無いため、除去後は空文字(= 未登録)になる。
const X_URL_PREFIX =
  /^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x\.com|twitter\.com)(?:\/|$)/iu;

const stripAt = (value: string): string => value.replace(/^@/u, '');

// streaming-account-notation.ts の防御方針(trim → URL prefix 除去 → 区切り文字で切断 → 先頭 @ 除去)を
// X ハンドルにも適用する。取込層(parse-master-rows.ts)は素の x 列の値をそのまま渡してくるため、
// URL 形式・生ハンドルのどちらでも同じ結果に正規化できるようにする。
// 先頭 @ 除去後にも trim を足すのは、`@ handle` のように @ とハンドルの間に空白が挟まる表記が
// マスタに紛れ込んでも、ハンドルの前後空白を残さないようにするため。
const parseXHandle = (x: string | undefined): string => {
  const trimmed = (x ?? '').trim();
  const withoutUrl = trimmed.replace(X_URL_PREFIX, '');
  const cut = withoutUrl.split(/[/?#]/u)[0] ?? '';
  return stripAt(cut).trim();
};

// candidates の index は 0..length-1 の範囲に収まることが computeRotationIndex の実装上
// 保証されているが、noUncheckedIndexedAccess 下では配列アクセスの型が `T | undefined` になる。
// フォールバックは candidates の先頭要素(first)から導く。「visibleId は必ず candidates
// (= 呼び出し元が組む slots)のいずれかの id である」という不変条件をこの関数の中だけで
// 閉じるためで、'streaming' のようなリテラルへ倒すと、呼び出し元が渡す slots の内容と無関係に
// 固定値へフォールバックする経路が生まれてしまう。
// candidates が空のときの分岐は、呼び出し元(selectPerformerAccountSlots)が候補 0 件を
// 早期 return で処理してから呼ぶため到達しない。到達可能性のための防御ではなく、
// 「first が存在する」という前提を型で表現できない(noUncheckedIndexedAccess)ことへの対処。
const pickVisibleId = (
  candidates: readonly PerformerAccountSlot[],
  now: Date,
  rotationIntervalSeconds: number | undefined,
): string => {
  const [first] = candidates;
  if (first === undefined) return '';
  const index = computeRotationIndex(now, rotationIntervalSeconds, candidates.length);
  return (candidates[index] ?? first).id;
};

export const selectPerformerAccountSlots = (
  performer: {
    readonly x?: string | undefined;
    readonly streamingChannel?: string | undefined;
  },
  now: Date,
  rotationIntervalSeconds: number | undefined,
): PerformerAccountSlots => {
  const streamingSlots = parseStreamingChannels(performer.streamingChannel).map(
    (channel, index): PerformerAccountSlot => ({
      // Why not 可視状態を id に使うと React key が変わってクロスフェードが壊れ、ハンドルを使うと
      // シート編集で再マウントされる。先頭を streaming に保つと単一配信先の DOM も変わらない。
      id: index === 0 ? 'streaming' : `streaming-${index + 1}`,
      source: 'streaming',
      platform: channel.platform,
      handle: channel.handle,
    }),
  );
  const xSlot: PerformerAccountSlot = {
    id: 'x',
    source: 'x',
    platform: 'x',
    handle: parseXHandle(performer.x),
  };
  const candidates = [...streamingSlots, xSlot].filter((slot) => slot.handle !== '');

  if (candidates.length === 0) {
    return {
      slots: [{ id: 'streaming', source: 'streaming', platform: undefined, handle: '' }],
      visibleId: 'streaming',
    };
  }

  return {
    slots: candidates,
    visibleId: pickVisibleId(candidates, now, rotationIntervalSeconds),
  };
};
