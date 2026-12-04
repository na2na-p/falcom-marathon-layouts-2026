import type { BackupDropSide } from '@/bundle/dashboard/sections/schedule-panel/decide-schedule-drop';

type DropIndicator = 'none' | 'top' | 'bottom';

type DecideDropIndicatorInput = {
  readonly isOver: boolean;
  readonly isDragging: boolean;
  readonly isScheduled: boolean;
  readonly activeIndex: number;
  readonly overIndex: number;
  readonly backupSide: BackupDropSide | undefined;
};

export const decideDropIndicator = ({
  isOver,
  isDragging,
  isScheduled,
  activeIndex,
  overIndex,
  backupSide,
}: DecideDropIndicatorInput): DropIndicator => {
  if (!isOver || isDragging || !isScheduled) return 'none';
  if (activeIndex < 0) return backupSide === undefined ? 'none' : backupSide === 'before' ? 'top' : 'bottom';
  // 下方向は arrayMove で over の下に着地するため、下端を示す。
  return activeIndex < overIndex ? 'bottom' : 'top';
};
