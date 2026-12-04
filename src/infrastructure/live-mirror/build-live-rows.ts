import type { LiveSchedulePublicationEntry } from '@/application/live-schedule-publisher';
import { toEpochMs } from '@/domain/time/wall-clock-time';
import type { SheetMatrix } from '@/infrastructure/live-mirror/live-mirror-gateway';

// 視聴者向けライブtab の確定列順(時間(JST)/ゲームタイトル/カテゴリ/走者/予定時間/機種 の 6 列)。
// ヘッダ名はマスタのスケジュールタブに揃え、視聴者が両タブを見比べられるようにする。
// 形式(単走/並走)列は走者列の人数から読み取れるため持たない。
// 進行状態(state)は Sheets 出力対象外: 内部 ProgressEntry.status に閉じる。
// 順序列・準備時間列・GameID 列・完了経過秒列は視聴者の関心外のため持たない。
// 時間(JST) 1 列で status により描き分け済みの値を扱う(描き分け責務は extension 層)。
const LIVE_TAB_HEADERS: readonly string[] = [
  '時間(JST)',
  'ゲームタイトル',
  'カテゴリ',
  '走者',
  '予定時間',
  '機種',
];

const pad2 = (value: number): string => String(value).padStart(2, '0');

// JST は UTC+9 固定。ホスト TZ に依存せず純粋に整形するため getUTC* を用いる。
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

// ISO 8601 文字列 → 'yyyy/mm/dd HH:mm'(JST)。Sheets の USER_ENTERED で人間可読日時として
// 解釈されるよう分単位に丸めた形式へ整形する。空文字/解釈不能は空セル相当を返す。
const formatJstDateTime = (iso: string): string => {
  if (iso === '') return '';
  const epochMs = toEpochMs(iso);
  if (!Number.isFinite(epochMs)) return '';
  const d = new Date(epochMs + JST_OFFSET_MS);
  return (
    `${d.getUTCFullYear()}/${pad2(d.getUTCMonth() + 1)}/${pad2(d.getUTCDate())} ` +
    `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
  );
};

// 秒(負値可) → 符号付き 'H:MM:SS'(マスタの hh:mm:ss 表記に整合)。
const formatDuration = (totalSeconds: number): string => {
  const negative = totalSeconds < 0;
  const abs = Math.abs(totalSeconds);
  const hours = Math.floor(abs / 3600);
  const minutes = Math.floor((abs % 3600) / 60);
  const seconds = abs % 60;
  return `${negative ? '-' : ''}${hours}:${pad2(minutes)}:${pad2(seconds)}`;
};

// 1 行射影。時間(JST)は entry.startTime(extension 層で status により描き分け済み)を JST 整形するのみで
// 本層は status を意識しない(関心の分離)。走者列は runnerNames を「、」で連結する
// (連結は表示整形の関心として本層に閉じる)。
const toRow = (entry: LiveSchedulePublicationEntry): readonly string[] => [
  formatJstDateTime(entry.startTime),
  entry.gameTitle,
  entry.category,
  entry.runnerNames.join('、'),
  formatDuration(entry.estimateSeconds),
  entry.platform,
];

// 進行射影 → ライブtab セル行列(先頭ヘッダ + 各エントリ行)。
export const buildLiveRows = (
  entries: readonly LiveSchedulePublicationEntry[],
): SheetMatrix => [LIVE_TAB_HEADERS, ...entries.map(toRow)];
