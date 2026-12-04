import { formatGameName } from '@/bundle/dashboard/lib/format-game-name';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';

// カタログから該当 gameId のタイトルを引く。未取込 / 未設定は配信者向け代替文言を返す。
// 内部 gameId はオペレーターに無意味なため fallback 文言へ含めない(調査用の ID は log 側で追う)。
export const resolveGameTitle = (
  catalog: GameCatalogDTO | undefined,
  gameId: string,
): string => {
  if (gameId === '') return '(対象ゲーム未設定)';
  if (catalog === undefined) return '(カタログ未取込)';
  const found = catalog.games.find((g) => g.id === gameId);
  return found === undefined
    ? '(カタログに該当ゲームがありません)'
    : formatGameName(found.title, found.category);
};
