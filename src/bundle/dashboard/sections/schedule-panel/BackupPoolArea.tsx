import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import type { ReactElement } from 'react';

import type { ScheduleMutationResult } from '@/application/schedule-operation-contract';
import { AckBanner } from '@/bundle/dashboard/components/AckBanner';
import { SubArea } from '@/bundle/dashboard/components/Section';
import type { AckState } from '@/bundle/dashboard/lib/ack-state';
import { palette, typography } from '@/bundle/dashboard/lib/theme';
import { BackupPoolRow } from '@/bundle/dashboard/sections/schedule-panel/BackupPoolRow';
import { describeScheduleMutationResult } from '@/bundle/dashboard/sections/schedule-panel/schedule-mutation-summary';
import { scrollableListStyle } from '@/bundle/dashboard/sections/schedule-panel/styles';
import type { GameDTO } from '@/domain/game/game';

// ── Backup pool SubArea (transferlist 風・row 単位で表示) ─────────────

export const BackupPoolArea = ({
  candidates,
  sortableIds,
  onAppend,
  ack,
  debugMode,
  canEdit,
  uncommittedGameIds,
}: {
  readonly candidates: readonly GameDTO[];
  readonly sortableIds: readonly string[];
  readonly onAppend: (gameId: string) => void;
  readonly ack: AckState<ScheduleMutationResult>;
  readonly debugMode: boolean;
  // advance 送信中は pool 側 append も disabled (差込で進行と矛盾しないようにする)。
  readonly canEdit: boolean;
  readonly uncommittedGameIds: ReadonlySet<string>;
}): ReactElement => (
  <SubArea title="バックアップゲームプール">
    {candidates.length === 0 ? (
      <p
        data-testid="backup-pool-empty"
        style={{
          margin: 0,
          ...typography.caption,
          color: palette.textMuted,
        }}
      >
        バックアップゲーム候補はありません (取込済ゲームは全て進行に組み込まれています)
      </p>
    ) : (
      <SortableContext
        items={[...sortableIds]}
        strategy={verticalListSortingStrategy}
      >
        {/* Schedule 側と高さを揃え、配信現場で「予備カード一覧」を一画面に収めるため scroll 化する。 */}
        <ul data-testid="backup-pool-rows" style={scrollableListStyle}>
          {candidates.map((game) => (
            <BackupPoolRow
              key={game.id}
              game={game}
              onAppend={onAppend}
              debugMode={debugMode}
              canEdit={canEdit}
              uncommitted={uncommittedGameIds.has(game.id)}
            />
          ))}
        </ul>
      </SortableContext>
    )}
    <AckBanner state={ack} renderSuccess={describeScheduleMutationResult} />
  </SubArea>
);
