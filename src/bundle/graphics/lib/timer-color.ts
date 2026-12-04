import type { RunnerStatus } from '@/domain/run/runner-status';

// graphics 配信タイマーの status 別表示色。
// per-runner 確定タイム・master タイマー(TimerDisplay) の text color を一元化し、
// 走者の進行状態 (notStarted / running / paused / finished / forfeit) を視覚的に伝える。
//
// パレットは RTA In Japan 系配信レイアウトの慣行 (完走=緑 / リタイア=赤 / 一時停止=黄/橙) に倣う。
// 背景は シアンのカード (DESIGN_PALETTE.cardCyan) を前提とし、視認性のため Tailwind 系の dark variant 寄りに調整する。
// notStarted は計測開始前を無彩色でトーンダウンさせる (RTA In Japan の未計測=グレー慣行)。
// mint 明背景では白/明灰が埋没するため、running の主テキスト色 (#1a1a1a) より明確に沈む中間灰を選ぶ。
// running は計測中の主情報として主テキスト色に揃える。
const timerColor = {
  notStarted: '#6b7280',
  running: '#1a1a1a',
  paused: '#b45309',
  finished: '#15803d',
  forfeit: '#b91c1c',
} as const satisfies Record<RunnerStatus, string>;

// status から表示色を返すヘルパー。
// status が未取得 (Replicant declared 前) の場合は notStarted に倒す (画面崩れ回避)。
export const resolveTimerColor = (status: RunnerStatus | undefined): string =>
  status === undefined ? timerColor.notStarted : timerColor[status];
