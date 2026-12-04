import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { CSSProperties, ReactElement } from 'react';

import {
  effectivePrepTimeSeconds,
  effectiveScheduledStartTime,
} from '@/application/read-scheduled-game-plan';
import { Badge } from '@/bundle/dashboard/components/Badge';
import { Button } from '@/bundle/dashboard/components/Button';
import { ConfirmButton } from '@/bundle/dashboard/components/ConfirmButton';
import { formatGameName } from '@/bundle/dashboard/lib/format-game-name';
import { formatElapsed, formatWallClockJst } from '@/bundle/dashboard/lib/operator-time-display';
import {
  scheduleEntryStatusLabel,
  scheduleEntryStatusTone,
} from '@/bundle/dashboard/lib/schedule-entry-status-presentation';
import { palette, radius, spacing } from '@/bundle/dashboard/lib/theme';
import {
  decideDropIndicator,
} from '@/bundle/dashboard/sections/schedule-panel/decide-drop-indicator';
import type { BackupDropSide } from '@/bundle/dashboard/sections/schedule-panel/decide-schedule-drop';
import {
  dragHandleStyle,
  embedActionsStyle,
  embedHeadingStyle,
  embedMetaStyle,
  embedTitleStyle,
  gameIdStyle,
  headingBadgesStyle,
  indexNumberStyle,
  metaCellStyle,
} from '@/bundle/dashboard/sections/schedule-panel/styles';
import type { GameDTO } from '@/domain/game/game';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';

// ── Schedule row (sortable) ─────────────────────────────────────────

export const ScheduleRow = ({
  entry,
  index,
  game,
  uncommitted,
  debugMode,
  onSkip,
  onReturnBackup,
  skipInFlight,
  returnBackupInFlight,
  canEdit,
  backupSide,
}: {
  readonly entry: ProgressEntryDTO;
  readonly index: number;
  readonly game: GameDTO | undefined;
  readonly uncommitted: boolean;
  readonly debugMode: boolean;
  readonly onSkip: (gameId: string, undo: boolean) => void;
  readonly onReturnBackup: (gameId: string) => void;
  readonly skipInFlight: boolean;
  readonly returnBackupInFlight: boolean;
  readonly canEdit: boolean;
  readonly backupSide: BackupDropSide | undefined;
}): ReactElement => {
  const isCurrent = entry.status === 'current';
  const isClosing = entry.status === 'closing';
  const isCancelled = entry.status === 'cancelled';
  const isFinished = entry.status === 'finished';
  // 予定(scheduled)のみが並べ替え可能な tier。完了/進行中/中止済みは位置固定とし、drag handle を出さず
  // drop 先にもしない(tier 不変条件の UI 側の担保・最終ガードは LiveSchedule.reorder)。
  const isScheduled = entry.status === 'scheduled';
  // sticky / 強調レンダリングは current と同列に扱う。
  const isCurrentLike = isCurrent || isClosing;

  // 非 scheduled 行は drag 不可(droppable は残し decideScheduleDrop 側で noop 判定させ、over 検出は保つ)。
  const sortable = useSortable({
    id: entry.gameId,
    disabled: { draggable: !isScheduled || !canEdit, droppable: false },
  });
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
    isOver,
    activeIndex,
    overIndex,
  } = sortable;

  // current/closing 行は ul scroll コンテナ内で position:sticky を当て、配信現場で進行中ゲームを
  // 見失わないように上端へ固定する。sticky と transform は同居すると containing block が
  // 切り替わって張り付きが効かなくなるため、ドラッグ中以外は transform を当てない。
  // zIndex は scroll 下を流れる他 row より明確に上に来るよう 2 を当てる (1 だと環境によって
  // 兄弟 sticky や transform 由来の stacking context と競合して overlap 描画が起きる)。
  // transform は並べ替え可能な scheduled 行にのみ当てる。非 scheduled(current/closing は sticky、
  // finished/cancelled は素の flow)は位置固定として transform を当てず、drag 中の視覚的なズレを防ぐ。
  const stickyOverride: CSSProperties =
    isCurrentLike && !isDragging
      ? { position: 'sticky', top: 0, zIndex: 2 }
      : isScheduled
        ? { transform: CSS.Transform.toString(transform), transition }
        : {};

  const dropIndicator = decideDropIndicator({
    isOver,
    isDragging,
    isScheduled,
    activeIndex,
    overIndex,
    backupSide,
  });
  const dropIndicatorStyle: CSSProperties = dropIndicator === 'none'
    ? {}
    : {
        boxShadow: `inset 0 ${dropIndicator === 'bottom' ? '-4px' : '4px'} 0 0 ${palette.accentPrimary}`,
      };

  // 未反映 marker: 左 border を warning (橙) でアクセント。current/closing の border 色より優先する
  // (operator にとっては「未反映」の方が即時性のある情報のため)。
  const leftBorderColor = uncommitted
    ? palette.accentWarning
    : isCurrentLike
      ? palette.accentPrimary
      : palette.border;

  // Discord embed 風 3 段 row: heading (タイトル + 状態) / meta (補助情報) / actions (ボタン)。
  // 補助情報を 1 行に詰め込まず縦に積むことで、長いタイトルが省略表記に飲まれて読めなくなる
  // 状態を解消する (heading 行は折返しさせ、tooltip でも全文を読めるようにする)。
  // sticky の current/closing 行は scroll 下の他 row の上に被さって描画される。背景が透過していると
  // 下層 row が透けて「タイトル文字が重なって読めない」状態になる。
  // 不透明 base (palette.bg2) を必ず塗り、その上に accentPrimary の極薄レイヤを linear-gradient で
  // 重ねて「進行中の枠」を視覚的に区別する。shorthand `background` だと CSSOM 実装によっては最終
  // color layer が落ちるため、backgroundColor/backgroundImage を分けて確実に opaque を保つ。
  const rowStyle: CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    gap: spacing.xs,
    backgroundColor: palette.bg2,
    backgroundImage: isCurrentLike
      ? 'linear-gradient(rgba(59, 130, 246, 0.05), rgba(59, 130, 246, 0.05))'
      : 'none',
    border: `1px solid ${isCurrentLike ? palette.accentPrimary : palette.border}`,
    borderLeft: `3px solid ${leftBorderColor}`,
    borderRadius: radius.inner,
    padding: `${spacing.xs} ${spacing.md}`,
    opacity: isDragging ? 0.4 : 1,
    ...stickyOverride,
    ...dropIndicatorStyle,
  };

  // EST は catalog 未取得 / orphan 時 '-'。formatElapsed は 1h 未満 mm:ss / 1h 以上 h:mm:ss。
  const estimateLabel =
    game === undefined ? '-' : formatElapsed(game.estimateSeconds);

  // タイトルが取れないケース(catalog 未配信 / orphan)では「(タイトル未取得)」を表示する。
  // gameId は配信現場で露出しないため fallback には使わない(debug モードのみ ID 併記)。
  const titleText = game === undefined
    ? '(タイトル未取得)'
    : formatGameName(game.title, game.category);

  // override は元値不変・マーカー単存で保持されるため、表示は effective(= override ?? 既定/計算値)を採る
  // (waiting-screen / live-mirror / Calculator と同じ選択則・共有 helper)。負の準備時間(前倒し)は符号を保持したまま出す。
  const effectiveScheduledTime = effectiveScheduledStartTime(entry);
  const effectivePrepSeconds = effectivePrepTimeSeconds(entry);

  return (
    <li
      ref={setNodeRef}
      data-testid={`schedule-row-${entry.gameId}`}
      data-uncommitted={uncommitted ? 'true' : undefined}
      style={rowStyle}
    >
      <div
        data-testid={`schedule-row-heading-${entry.gameId}`}
        style={embedHeadingStyle}
      >
        {/* drag handle は予定(scheduled)行のみ表示する。完了/進行中/中止済みは並べ替え不可のため
            handle 自体を出さない(tier 不変条件の UI 側の担保・「不可能 zone を出さない」= disabled 表示)。 */}
        {isScheduled && (
          <button
            type="button"
            data-testid={`schedule-row-drag-${entry.gameId}`}
            aria-label={`「${titleText}」をドラッグして並び替え`}
            {...attributes}
            {...listeners}
            style={dragHandleStyle}
          >
            ⠿
          </button>
        )}
        <span style={indexNumberStyle}>{index + 1}.</span>
        {debugMode && (
          <span
            data-testid={`schedule-row-gameid-${entry.gameId}`}
            style={gameIdStyle}
          >
            {entry.gameId}
          </span>
        )}
        <span
          data-testid={`schedule-row-title-${entry.gameId}`}
          title={titleText}
          style={embedTitleStyle}
        >
          {titleText}
        </span>
        <div style={headingBadgesStyle}>
          {uncommitted && (
            <Badge tone="warning" testId={`schedule-row-uncommitted-${entry.gameId}`}>
              未反映
            </Badge>
          )}
          <Badge tone={scheduleEntryStatusTone(entry.status)}>
            {scheduleEntryStatusLabel(entry.status)}
          </Badge>
          {entry.isBackup === true && (
            <Badge tone="neutral" testId={`schedule-row-backup-${entry.gameId}`}>
              バックアップ
            </Badge>
          )}
        </div>
      </div>
      <div
        data-testid={`schedule-row-meta-${entry.gameId}`}
        style={embedMetaStyle}
      >
        <span
          data-testid={`schedule-row-est-${entry.gameId}`}
          style={metaCellStyle}
        >
          EST {estimateLabel}
        </span>
        <span style={metaCellStyle}>
          予定 {formatWallClockJst(effectiveScheduledTime)}
        </span>
        <span style={metaCellStyle}>準備 {effectivePrepSeconds ?? '-'}s</span>
        <span style={metaCellStyle}>
          実 {formatWallClockJst(entry.actualStartTime)}
        </span>
        <span style={metaCellStyle}>
          {entry.finalElapsedSeconds === undefined
            ? 'タイム -'
            : `タイム ${formatElapsed(entry.finalElapsedSeconds)}`}
        </span>
      </div>
      <div
        data-testid={`schedule-row-actions-${entry.gameId}`}
        style={embedActionsStyle}
      >
        {isCurrent && (
          <ConfirmButton
            testId={`schedule-stop-current-${entry.gameId}`}
            tone="danger"
            size="xs"
            confirmMessage={`「${titleText}」の中止を準備します。あとで「配信に反映する」を押すまで配信は変わりません。続けますか?`}
            onConfirm={() => { onSkip(entry.gameId, false); }}
            loading={skipInFlight}
            disabled={!canEdit}
          >
            このゲームの中止を準備
          </ConfirmButton>
        )}
        {!isFinished && !isCancelled && !isCurrentLike && (
          <ConfirmButton
            testId={`schedule-skip-${entry.gameId}`}
            tone="danger"
            size="xs"
            confirmMessage={`「${titleText}」のスキップを準備します。あとで「配信に反映する」を押すまで配信は変わりません。続けますか?`}
            onConfirm={() => { onSkip(entry.gameId, false); }}
            loading={skipInFlight}
            disabled={!canEdit}
          >
            スキップを準備
          </ConfirmButton>
        )}
        {isCancelled && (
          <Button
            tone="success"
            size="xs"
            testId={`schedule-unskip-${entry.gameId}`}
            onClick={() => { onSkip(entry.gameId, true); }}
            disabled={!canEdit}
          >
            スキップ取消を準備
          </Button>
        )}
        {entry.isBackup === true && isScheduled && (
          <ConfirmButton
            testId={`schedule-return-backup-${entry.gameId}`}
            tone="warning"
            size="xs"
            confirmMessage={`「${titleText}」をバックアッププールに戻す準備をします。あとで「配信に反映する」を押すまで配信は変わりません。続けますか?`}
            onConfirm={() => { onReturnBackup(entry.gameId); }}
            loading={returnBackupInFlight}
            disabled={!canEdit}
          >
            バックアッププールに戻す
          </ConfirmButton>
        )}
      </div>
    </li>
  );
};
