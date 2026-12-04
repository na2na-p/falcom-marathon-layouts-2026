import type { ReactElement } from 'react';
import { useMemo } from 'react';

import type { CurrentGameIdDTO } from '@/application/run-observation-contract';
import { Section } from '@/bundle/dashboard/components/Section';
import { isDebugMode } from '@/bundle/dashboard/lib/debug-mode';
import { formatGameName } from '@/bundle/dashboard/lib/format-game-name';
import {
  palette,
  spacing,
  typography,
} from '@/bundle/dashboard/lib/theme';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';

// 操作 panel との重複を避け、現在ゲームとカタログ件数だけを表示する。
// 配信オペレーターには内部 gameId を露出させない (catalog title 解決で対応・GameID が必要な障害調査時は
// URL query `?debug=1` を付けて開くと併記表示に切り替わる)。
type StatusOverviewSectionProps = {
  readonly currentGameId: CurrentGameIdDTO | undefined;
  readonly gameCatalog: GameCatalogDTO | undefined;
};

// catalog から id→title を解決する型エイリアス (内部での lookup helper 用)。
// 未登録時は undefined。呼び出し側で「(タイトル未取得)」へ落とす。
type TitleResolver = (gameId: string | null | undefined) => string | undefined;

// 配信オペレーター向け表示テキスト。catalog title を優先し、無ければ「(タイトル未取得)」。
// debug モードでは title の後ろに [gameId] を併記する (障害調査用 URL query)。
const formatGameDisplay = (
  gameId: string | null | undefined,
  resolve: TitleResolver,
  debug: boolean,
): string => {
  if (gameId === null || gameId === undefined) return '(なし)';
  const title = resolve(gameId) ?? '(タイトル未取得)';
  return debug ? `${title} [${gameId}]` : title;
};

export const StatusOverviewSection = ({
  currentGameId,
  gameCatalog,
}: StatusOverviewSectionProps): ReactElement => {
  // debug モード判定は mount 時 1 回 (URL query が動的に変わる前提ではないため)。
  const debugMode = useMemo(() => isDebugMode(), []);
  // 各表示で title 解決を共通化する。catalog 未取込時は常に undefined を返す。
  const resolveTitle = useMemo<TitleResolver>(() => {
    if (gameCatalog === undefined) return (): string | undefined => undefined;
    const byId = new Map(gameCatalog.games.map((g) => [g.id, formatGameName(g.title, g.category)]));
    return (id): string | undefined =>
      id === null || id === undefined ? undefined : byId.get(id);
  }, [gameCatalog]);

  return (
    <Section
      testId="section-status-overview"
      title="いまの配信ステータス"
      subtitle="現在のゲームとカタログ件数を確認します。操作は配信進行で行います"
    >
      <dl
        data-testid="status-summary"
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(140px, max-content) 1fr',
          gap: `${spacing.sm} ${spacing.md}`,
          margin: 0,
          ...typography.caption,
          fontFamily: typography.fontFamily,
        }}
      >
        <dt style={dtStyle}>いま映してるゲーム</dt>
        <dd style={ddStyle}>
          {currentGameId?.gameId === undefined ? (
            <Muted>(なし)</Muted>
          ) : (
            <span>
              {formatGameDisplay(currentGameId.gameId, resolveTitle, debugMode)}
            </span>
          )}
        </dd>

        <dt style={dtStyle}>ゲーム一覧</dt>
        <dd style={ddStyle}>
          {gameCatalog === undefined ? (
            <Muted>未取込です。マスタ取込でゲームを取り込んでください</Muted>
          ) : (
            <span>
              <strong>{gameCatalog.games.length}</strong> 件
            </span>
          )}
        </dd>
      </dl>
    </Section>
  );
};

const Muted = ({ children }: { readonly children: string }): ReactElement => (
  <span style={{ color: palette.textMuted }}>{children}</span>
);

const dtStyle = {
  margin: 0,
  color: palette.textSecondary,
  ...typography.label,
  fontFamily: typography.fontFamily,
} as const;
const ddStyle = {
  margin: 0,
  color: palette.textPrimary,
  ...typography.body,
  fontFamily: typography.fontFamily,
} as const;
