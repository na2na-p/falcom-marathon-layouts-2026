// 配信画面とは表示精度と用途が異なるため、graphics の整形処理とは共有しない。
const pad2 = (n: number): string => (n < 10 ? `0${n}` : `${n}`);

export const formatElapsed = (totalSeconds: number | undefined): string => {
  if (totalSeconds === undefined) return '--:--';
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  if (hours > 0) return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  return `${pad2(minutes)}:${pad2(seconds)}`;
};

// マスタの時刻は JST 前提のため、閲覧環境のローカル TZ には依存させない。
export const formatWallClockJst = (iso: string | null | undefined): string => {
  if (iso === undefined || iso === null) return '--:--:--';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--:--:--';
  const jst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  return `${pad2(jst.getUTCHours())}:${pad2(jst.getUTCMinutes())}:${pad2(jst.getUTCSeconds())}`;
};
