import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { CSSProperties, ReactElement } from 'react';

import { Badge } from '@/bundle/dashboard/components/Badge';
import { Button } from '@/bundle/dashboard/components/Button';
import { formatGameName } from '@/bundle/dashboard/lib/format-game-name';
import { formatElapsed } from '@/bundle/dashboard/lib/operator-time-display';
import { palette, radius, spacing } from '@/bundle/dashboard/lib/theme';
import { BACKUP_DRAG_ID_PREFIX } from '@/bundle/dashboard/sections/schedule-panel/decide-schedule-drop';
import {
  dragHandleStyle,
  embedActionsStyle,
  embedHeadingStyle,
  embedMetaStyle,
  embedTitleStyle,
  gameIdStyle,
  metaCellStyle,
} from '@/bundle/dashboard/sections/schedule-panel/styles';
import type { GameDTO } from '@/domain/game/game';

export const BackupPoolRow = ({
  game,
  onAppend,
  debugMode,
  canEdit,
  uncommitted,
}: {
  readonly game: GameDTO;
  readonly onAppend: (gameId: string) => void;
  readonly debugMode: boolean;
  readonly canEdit: boolean;
  readonly uncommitted: boolean;
}): ReactElement => {
  const sortable = useSortable({
    id: `${BACKUP_DRAG_ID_PREFIX}${game.id}`,
    disabled: !canEdit,
  });
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = sortable;
  const gameName = formatGameName(game.title, game.category);

  // Schedule row と同じ embed 形式 (heading / meta / actions の 3 段)。配信オペレーターが
  // 本編 entry とバックアップ候補の予測時間を直接比較できるよう、meta 段に EST だけを出す。
  // 進行系メタ (予定/実/タイム) は pool には存在しないため省略する。
  const rowStyle: CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    gap: spacing.xs,
    background: palette.bg2,
    border: `1px dashed ${palette.borderStrong}`,
    borderRadius: radius.inner,
    padding: `${spacing.sm} ${spacing.md}`,
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <li
      ref={setNodeRef}
      data-testid={`backup-row-${game.id}`}
      style={rowStyle}
    >
      <div
        data-testid={`backup-row-heading-${game.id}`}
        style={embedHeadingStyle}
      >
        <button
          type="button"
          data-testid={`backup-row-drag-${game.id}`}
          aria-label={`「${gameName}」をドラッグしてスケジュールへ差し込み`}
          {...attributes}
          {...listeners}
          style={dragHandleStyle}
        >
          ⠿
        </button>
        {debugMode && (
          <span
            data-testid={`backup-row-gameid-${game.id}`}
            style={gameIdStyle}
          >
            {game.id}
          </span>
        )}
        <span
          title={gameName}
          style={embedTitleStyle}
        >
          {gameName}
        </span>
        {uncommitted && <Badge tone="warning">未反映</Badge>}
      </div>
      <div
        data-testid={`backup-row-meta-${game.id}`}
        style={embedMetaStyle}
      >
        <span
          data-testid={`backup-row-est-${game.id}`}
          style={metaCellStyle}
        >
          EST {formatElapsed(game.estimateSeconds)}
        </span>
      </div>
      <div
        data-testid={`backup-row-actions-${game.id}`}
        style={embedActionsStyle}
      >
        <Button
          tone="warning"
          size="xs"
          testId={`backup-append-${game.id}`}
          onClick={() => { onAppend(game.id); }}
          disabled={!canEdit}
        >
          末尾への追加を準備
        </Button>
      </div>
    </li>
  );
};
