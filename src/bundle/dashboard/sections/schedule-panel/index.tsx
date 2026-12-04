import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import type { ReactElement, ReactNode } from 'react';
import { useMemo, useState } from 'react';

import type { MessageTransport } from '@/application/message-operation';
import type { TimerDisplayDTO } from '@/application/run-observation-contract';
import type { ScheduleGoToPayload, ScheduleOverridePlanPayload } from '@/application/schedule-operation-contract';
import { AckBanner } from '@/bundle/dashboard/components/AckBanner';
import { Button } from '@/bundle/dashboard/components/Button';
import { Field } from '@/bundle/dashboard/components/Field';
import { Select } from '@/bundle/dashboard/components/Input';
import { Section, SubArea } from '@/bundle/dashboard/components/Section';
import {
  createScheduleSenders,
  useScheduleProjection,
} from '@/bundle/dashboard/hooks/use-schedule-projection';
import { isDebugMode } from '@/bundle/dashboard/lib/debug-mode';
import { formatGameName } from '@/bundle/dashboard/lib/format-game-name';
import {
  liveCurrentEntry,
  liveNextScheduledEntry,
  pendingChangeDescription,
} from '@/bundle/dashboard/lib/schedule-projection';
import { palette, typography } from '@/bundle/dashboard/lib/theme';
import { BackupPoolArea } from '@/bundle/dashboard/sections/schedule-panel/BackupPoolArea';
import { DangerZoneArea } from '@/bundle/dashboard/sections/schedule-panel/DangerZoneArea';
import type { DragPreviewData } from '@/bundle/dashboard/sections/schedule-panel/DragPreviewCard';
import { DragPreviewCard } from '@/bundle/dashboard/sections/schedule-panel/DragPreviewCard';
import { OverridePlanArea } from '@/bundle/dashboard/sections/schedule-panel/OverridePlanArea';
import { PendingCommitBar } from '@/bundle/dashboard/sections/schedule-panel/PendingCommitBar';
import { ScheduleRow } from '@/bundle/dashboard/sections/schedule-panel/ScheduleRow';
import type { BackupDropSide } from '@/bundle/dashboard/sections/schedule-panel/decide-schedule-drop';
import {
  BACKUP_DRAG_ID_PREFIX,
  decideScheduleDrop,
} from '@/bundle/dashboard/sections/schedule-panel/decide-schedule-drop';
import { describeScheduleMutationResult } from '@/bundle/dashboard/sections/schedule-panel/schedule-mutation-summary';
import {
  scrollableListStyle,
  transferlistColumnStyle,
  transferlistStyle,
} from '@/bundle/dashboard/sections/schedule-panel/styles';
import type { GameDTO } from '@/domain/game/game';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';

// 進行スケジュールパネル(transferlist 風 + pending commit モード)。
// gameId は配信現場では露出せず、`?debug=1` URL query のときだけ row に併記する(オペレーターは
// タイトル認知)。同名タイトルの曖昧性は順序# とタイトルで識別する。

type SchedulePanelSectionProps = {
  readonly sendMessage: MessageTransport;
  readonly liveSchedule: LiveScheduleDTO | undefined;
  readonly gameCatalog: GameCatalogDTO | undefined;
  readonly timerControls?: ReactNode;
  readonly timerDisplay?: TimerDisplayDTO | undefined;
};


const backupDropSide = (event: DragEndEvent): BackupDropSide | undefined => {
  const translated = event.active.rect.current.translated;
  if (translated === null || event.over === null) return undefined;
  return translated.top + translated.height / 2 < event.over.rect.top + event.over.rect.height / 2
    ? 'before'
    : 'after';
};

export const SchedulePanelSection = ({
  sendMessage,
  liveSchedule,
  gameCatalog,
  timerControls,
  timerDisplay,
}: SchedulePanelSectionProps): ReactElement => {
  const entries = useMemo(
    () => liveSchedule?.entries ?? [],
    [liveSchedule],
  );

  const senders = useMemo(
    () => createScheduleSenders(sendMessage),
    [sendMessage],
  );
  const {
    projection,
    pendingChanges,
    enqueue,
    commit,
    discard,
    canAdvance,
    canEdit,
    isApplying,
    advanceInFlight,
    immediateOperationInFlight,
    acks,
    canDiscard,
    canCommit,
    commitBlockedReason,
    getGuardDecision,
    executeImmediate,
  } = useScheduleProjection(
    entries,
    senders,
    timerDisplay,
  );

  // catalog を gameId キーで lookup できるよう Map に格納する。row 表示時の title / EST 解決と、
  // DragOverlay preview の title 解決に共通利用する (orphan id は undefined を返す)。
  const gameById = useMemo(() => {
    if (gameCatalog === undefined) return new Map<string, GameDTO>();
    return new Map(gameCatalog.games.map((g) => [g.id, g]));
  }, [gameCatalog]);

  // Backup pool: master catalog のうち projection に未配置のゲームを差集合で抽出する。
  // pending 中の insertBackup で取り込まれた gameId は pool から消えるため、二重差込が起きない。
  const backupCandidates = useMemo<readonly GameDTO[]>(() => {
    if (gameCatalog === undefined) return [];
    const placed = new Set(projection.entries.map((e) => e.gameId));
    return gameCatalog.games.filter((g) => !placed.has(g.id));
  }, [gameCatalog, projection.entries]);

  // ドラッグ中の active id を保持する (DragOverlay の中身決定 + drop indicator 抑制用)。
  // undefined のときはドラッグ非活性で DragOverlay は描画しない。
  const [activeDragId, setActiveDragId] = useState<string | undefined>(
    undefined,
  );
  const [immediateGameId, setImmediateGameId] = useState('');
  const [backupDrop, setBackupDrop] = useState<{
    readonly overId: string;
    readonly side: BackupDropSide | undefined;
  } | undefined>(undefined);

  // debug モード判定は mount 時 1 回(URL query が動的に変わる前提ではないため)。
  const debugMode = useMemo(() => isDebugMode(), []);

  // 動詞型ボタンの 1 クリック発火。
  const dispatchGoTo = (payload: ScheduleGoToPayload): void => {
    executeImmediate({ kind: 'goTo', payload });
  };

  const handleGoFirst = (): void => {
    dispatchGoTo({ target: 'first', commit: true });
  };

  const handleGoToGame = (gameId: string): void => {
    dispatchGoTo({ target: { gameId }, commit: true });
  };

  const dispatchOverridePlan = (payload: ScheduleOverridePlanPayload): void => {
    executeImmediate({ kind: 'overridePlan', payload });
  };

  const liveCurrent = liveCurrentEntry(entries);
  const liveNext = liveNextScheduledEntry(entries);
  const selectedGoToTarget: ScheduleGoToPayload['target'] = immediateGameId === ''
    ? 'first'
    : { gameId: immediateGameId };
  const goToDecision = getGuardDecision({ kind: 'goTo', target: selectedGoToTarget });
  const goFirstDecision = getGuardDecision({ kind: 'goTo', target: 'first' });
  const overrideDecision = getGuardDecision({ kind: 'override' });
  const advanceDecision = liveCurrent === undefined
    ? { allowed: false, reason: '現在のゲームがありません' }
    : getGuardDecision({ kind: 'prepareAdvance', gameId: liveCurrent.gameId });
  const canPrepareAdvance = canAdvance && advanceDecision.allowed;
  const advanceReason = advanceDecision.allowed ? undefined : advanceDecision.reason;
  const advanceLabel = liveNext === undefined
    ? 'このゲームの進行終了を準備'
    : '次のゲームへの切替を準備';
  const handleAdvance = (): void => {
    if (!canPrepareAdvance || liveCurrent === undefined) return;
    handleAdvanceFromClosing(liveCurrent.gameId);
  };

  const handleSkip = (gameId: string, undo: boolean): void => {
    if (!canEdit) return;
    enqueue({ kind: 'skip', gameId, undo });
  };

  const handleReturnBackup = (gameId: string): void => {
    if (!canEdit) return;
    enqueue({ kind: 'returnBackup', gameId });
  };

  const handleAdvanceFromClosing = (gameId: string): void => {
    if (
      !canPrepareAdvance ||
      liveCurrent?.gameId !== gameId
    ) return;
    enqueue({ kind: 'advance', gameId });
  };

  const handleAppendBackup = (gameId: string): void => {
    if (!canEdit) return;
    enqueue({
      kind: 'insertBackup',
      gameId,
      position: projection.entries.length,
    });
  };

  const handleDragStart = (event: DragStartEvent): void => {
    setActiveDragId(String(event.active.id));
  };

  const handleDragCancel = (): void => {
    setActiveDragId(undefined);
    setBackupDrop(undefined);
  };

  const handleDragMove = (event: DragEndEvent): void => {
    if (!String(event.active.id).startsWith(BACKUP_DRAG_ID_PREFIX) || event.over === null) {
      setBackupDrop(undefined);
      return;
    }
    setBackupDrop({ overId: String(event.over.id), side: backupDropSide(event) });
  };

  const handleDragEnd = (event: DragEndEvent): void => {
    setActiveDragId(undefined);
    setBackupDrop(undefined);
    if (!canEdit) return;
    // scheduled(予定)tier の gameId 集合。reorder/insertBackup の drop 先制約(tier 不変条件)に使う。
    const scheduledIds = new Set(
      projection.entries
        .filter((e) => e.status === 'scheduled')
        .map((e) => e.gameId),
    );
    const decision = decideScheduleDrop({
      scheduleIds: projection.entries.map((e) => e.gameId),
      scheduledIds,
      activeId: String(event.active.id),
      overId: event.over === null ? undefined : String(event.over.id),
      backupSide: backupDropSide(event),
    });
    if (decision.kind === 'reorder') {
      enqueue({ kind: 'reorder', orderedIds: decision.orderedIds });
      return;
    }
    if (decision.kind === 'insertBackup') {
      enqueue({
        kind: 'insertBackup',
        gameId: decision.gameId,
        position: decision.position,
      });
      return;
    }
  };

  // PointerSensor の activationConstraint: distance=4 を入れることで、row 内の通常クリック
  // (移動・スキップ等) がドラッグ開始扱いにならず両立する。
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 4 },
    }),
  );

  // backup row 側の sortable id は `backup:` prefix 付き (decideScheduleDrop の判定根拠)。
  const backupSortableIds = backupCandidates.map(
    (g) => `${BACKUP_DRAG_ID_PREFIX}${g.id}`,
  );
  const gameNameFor = (gameId: string): string => {
    const game = gameById.get(gameId);
    return game === undefined
      ? 'タイトル未取得'
      : formatGameName(game.title, game.category);
  };

  // DragOverlay に渡す preview メタ。schedule row drag なら entry 由来、backup row drag なら
  // catalog 由来の game を解決する。orphan / 不正 id は undefined を返し overlay を抑制する。
  const dragPreview = ((): DragPreviewData | undefined => {
    if (activeDragId === undefined) return undefined;
    if (activeDragId.startsWith(BACKUP_DRAG_ID_PREFIX)) {
      const id = activeDragId.slice(BACKUP_DRAG_ID_PREFIX.length);
      const game = gameById.get(id);
      if (game === undefined) return undefined;
      return { kind: 'backup', gameId: id, title: game.title, category: game.category };
    }
    const game = gameById.get(activeDragId);
    return {
      kind: 'schedule',
      gameId: activeDragId,
      title: game?.title,
      category: game?.category,
    };
  })();

  return (
    <Section
      testId="section-schedule-panel"
      title="配信進行"
      subtitle="配信中の現在・次のゲームを確認し、準備した変更は「配信に反映する」で確定します"
    >
      <SubArea title="配信中の進行" testId="schedule-live-overview">
        <div data-testid="schedule-live-current">現在: {liveCurrent === undefined ? 'ありません' : gameNameFor(liveCurrent.gameId)}</div>
        <div data-testid="schedule-live-next">次: {liveNext === undefined ? 'ありません（最終ゲーム）' : gameNameFor(liveNext.gameId)}</div>
        {timerControls}
      </SubArea>
      <PendingCommitBar
        pendingCount={pendingChanges.length}
        descriptions={pendingChanges.map((change) => pendingChangeDescription(change, gameNameFor))}
        onApply={commit}
        onDiscard={discard}
        applyInFlight={isApplying}
        canDiscard={canDiscard}
        canApply={canCommit}
        blockedReason={commitBlockedReason}
      />
      <SubArea title="切替の準備">
        <Button
          tone="primary"
          testId="schedule-advance"
          onClick={handleAdvance}
          disabled={!canPrepareAdvance}
          loading={advanceInFlight}
        >
          {advanceLabel}
        </Button>
        {advanceReason !== undefined && <span data-testid="schedule-advance-reason">{advanceReason}</span>}
      </SubArea>
      <SubArea title="今すぐ反映する操作">
        <Field label="予定のゲーム">
          <Select
            testId="schedule-immediate-game"
            value={immediateGameId}
            onChange={(event) => { setImmediateGameId(event.target.value); }}
          >
            <option value="">ゲームを選択</option>
            {entries
              .filter((entry) => entry.status === 'scheduled')
              .map((entry) => (
                <option key={entry.gameId} value={entry.gameId}>
                  {gameNameFor(entry.gameId)}
                </option>
              ))}
          </Select>
        </Field>
        <Button
          tone="warning"
          testId="schedule-immediate-go"
          disabled={immediateGameId === '' || !goToDecision.allowed}
          onClick={() => { handleGoToGame(immediateGameId); }}
        >
          このゲームへ今すぐ切り替える
        </Button>
        {!goToDecision.allowed && <span data-testid="schedule-immediate-reason">{goToDecision.reason}</span>}
      </SubArea>
      <AckBanner state={acks.goTo} />
      <DndContext
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragOver={handleDragMove}
        onDragMove={handleDragMove}
        onDragCancel={handleDragCancel}
        onDragEnd={handleDragEnd}
      >
        {/* transferlist 風レイアウト: 左 Schedule (配信メイン) / 右 Backup pool (補助)。
            配信オペレーターは「次に進む順序」を主に見るため、メインの一覧を左に置く。
            min-width:0 は flex 子要素の overflow:auto が縮まないと scroll が効かなくなる回避策。 */}
        <div data-testid="schedule-transferlist" style={transferlistStyle}>
          <div style={transferlistColumnStyle}>
            <SubArea title="予定を編集">
              {projection.entries.length === 0 ? (
                <p
                  data-testid="schedule-rows-empty"
                  style={{
                    margin: 0,
                    ...typography.caption,
                    color: palette.textMuted,
                  }}
                >
                  進行予定がありません。先にマスタ取込でゲームを取り込んでください。
                </p>
              ) : (
                <SortableContext
                  items={projection.entries.map((e) => e.gameId)}
                  strategy={verticalListSortingStrategy}
                >
                  {/* 22 件超でも快適にスクロールできるよう max-height + overflow-y を ul に直接。
                      current 行は position:sticky を当てるため、scroll 親も ul 自身にする。 */}
                  <ul data-testid="schedule-rows" style={scrollableListStyle}>
                    {projection.entries.map((entry, index) => (
                      <ScheduleRow
                        key={entry.gameId}
                        entry={entry}
                        index={index}
                        game={gameById.get(entry.gameId)}
                        uncommitted={projection.uncommittedGameIds.has(
                          entry.gameId,
                        )}
                        debugMode={debugMode}
                        onSkip={handleSkip}
                        onReturnBackup={handleReturnBackup}
                        skipInFlight={acks.skip.kind === 'pending'}
                        returnBackupInFlight={acks.returnBackup.kind === 'pending'}
                        canEdit={canEdit}
                        backupSide={backupDrop?.overId === entry.gameId ? backupDrop.side : undefined}
                      />
                    ))}
                  </ul>
                </SortableContext>
              )}
              <AckBanner state={acks.reorder} renderSuccess={describeScheduleMutationResult} />
              <AckBanner state={acks.skip} renderSuccess={describeScheduleMutationResult} />
              <AckBanner state={acks.returnBackup} renderSuccess={describeScheduleMutationResult} />
              <AckBanner state={acks.advanceFromClosing} renderSuccess={describeScheduleMutationResult} />
            </SubArea>
          </div>
          <div style={transferlistColumnStyle}>
            <BackupPoolArea
              candidates={backupCandidates}
              uncommittedGameIds={projection.uncommittedGameIds}
              sortableIds={backupSortableIds}
              onAppend={handleAppendBackup}
              ack={acks.insertBackup}
              debugMode={debugMode}
              canEdit={canEdit}
            />
          </div>
        </div>
        {/* DragOverlay は body 直下相当に portal される (DndContext の子で OK)。
            ドラッグ中のカードを浮遊表示し「どこから来たカードか」を視覚的に保つ。 */}
        <DragOverlay dropAnimation={null}>
          {dragPreview === undefined ? null : (
            <DragPreviewCard preview={dragPreview} debugMode={debugMode} />
          )}
        </DragOverlay>
      </DndContext>
      <OverridePlanArea
        entries={entries}
        gameById={gameById}
        debugMode={debugMode}
        onSubmit={dispatchOverridePlan}
        ack={acks.overridePlan}
        submitInFlight={immediateOperationInFlight || isApplying}
        disabled={!overrideDecision.allowed}
      />
      <DangerZoneArea
        onGoFirst={handleGoFirst}
        hasRestartableEntries={entries.some((entry) => entry.status !== 'cancelled')}
        goFirstInFlight={immediateOperationInFlight}
        disabled={!goFirstDecision.allowed}
      />
    </Section>
  );
};
