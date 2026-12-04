import type { GameId } from '@/domain/game/game-id';
import type {
  ProgressEntry,
  ProgressEntryDTO,
} from '@/domain/progress/progress-entry';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';

// LiveSchedule 集約が内包する進行エントリの列(First Class Collection)。順序保持で ProgressEntry を保持し、
// 「現在(status=current)」は専用フィールドを持たず status の射影として都度算出する。
// 参照(検索・射影・件数)・置換に加え、編集操作(挿入・並べ替え)を備える。GameId 一意・順序保持と
// いったコレクションの不変条件は本コレクションが担保する(関心の分離)。不変であり更新系は新インスタンスを返す。
export class ProgressEntryList {
  private readonly entries: readonly ProgressEntry[];

  private constructor(entries: readonly ProgressEntry[]) {
    this.entries = Object.freeze([...entries]);
  }

  // 集約(LiveSchedule)内専用の生成口。検証済み ProgressEntry 群を順序保持で受け取り組み立てる。
  static fromEntries(entries: readonly ProgressEntry[]): ProgressEntryList {
    return new ProgressEntryList(entries);
  }

  toArray(): readonly ProgressEntry[] {
    return this.entries;
  }

  // GameId に対応する進行エントリを返す。不在は正常な検索結果として undefined を返す(失敗ではない)。
  findByGameId(gameId: GameId): ProgressEntry | undefined {
    return this.entries.find((entry) => entry.gameId === gameId);
  }

  // 現在(status=current)の射影。非保持で都度算出する。高々1の前提で先頭を返す。
  current(): ProgressEntry | undefined {
    return this.entries.find((entry) => entry.status === 'current');
  }

  // 枠継続(status=closing)の射影。走者完走→自動 stop 後に current から遷移した枠継続状態の検出に用いる。
  // closing も current と同様「配信枠を占有する active 状態」であり、ensureCurrent の no-op 判定で参照する。
  closing(): ProgressEntry | undefined {
    return this.entries.find((entry) => entry.status === 'closing');
  }

  // 次の予定(status=scheduled)の先頭。順序保持の列から最初の予定エントリを返す。
  firstScheduled(): ProgressEntry | undefined {
    return this.entries.find((entry) => entry.status === 'scheduled');
  }

  // 同一 GameId のエントリを差し替えた新リストを返す(位置=順序は保持)。対象が不在なら無変化。
  replace(entry: ProgressEntry): ProgressEntryList {
    return new ProgressEntryList(
      this.entries.map((existing) =>
        existing.gameId === entry.gameId ? entry : existing,
      ),
    );
  }

  rewind(): ProgressEntryList {
    return new ProgressEntryList(this.entries.map((entry) =>
      entry.status === 'finished' || entry.status === 'closing' || entry.status === 'current'
        ? entry.rewind()
        : entry,
    ));
  }

  remove(gameId: GameId): ProgressEntryList {
    return new ProgressEntryList(
      this.entries.filter((entry) => entry.gameId !== gameId),
    );
  }

  // 指定位置にエントリを差し込んだ新リストを返す(差し込みで以降が後続へずれ、既存は上書き/消失しない)。
  // 挿入位置は 0..length(末尾追加を含む)に限り、範囲外は VALIDATION。GameId 一意の不変条件を満たすため、
  // 既存と重複する GameId の挿入は現状態との衝突として CONFLICT で拒否する。
  // さらに tier 不変条件を課す: 予定(scheduled)以外の進行エントリ(current/closing/finished/cancelled)より
  // 前へは差し込めない(進行済み/進行中の時系列より前へ予定を割り込ませる時系列矛盾を reorder と対称に拒否する)。
  // 最小許容位置 = 末尾の非 scheduled の直後(全 scheduled なら 0=任意位置可・全終端なら末尾のみ)。
  insertAt(
    entry: ProgressEntry,
    index: number,
  ): Result<ProgressEntryList, AppError> {
    if (index < 0 || index > this.entries.length) {
      return err(appError('VALIDATION', `挿入位置が範囲外です: ${index}`));
    }
    if (this.entries.some((existing) => existing.gameId === entry.gameId)) {
      return err(
        appError(
          'CONFLICT',
          `挿入する GameId が既存と重複しています: ${entry.gameId}`,
        ),
      );
    }
    // 最小許容位置は「末尾の非 scheduled エントリの次」。非 scheduled が無ければ 0(全 scheduled は任意位置可)。
    const minIndex = this.entries.reduce(
      (min, existing, existingIndex) =>
        existing.status !== 'scheduled' ? existingIndex + 1 : min,
      0,
    );
    if (index < minIndex) {
      return err(
        appError(
          'VALIDATION',
          '予定(scheduled)以外の進行エントリより前には差し込めません(差し込みは進行中/完了済みの直後〜末尾に限られます)',
        ),
      );
    }
    return ok(
      new ProgressEntryList([
        ...this.entries.slice(0, index),
        entry,
        ...this.entries.slice(index),
      ]),
    );
  }

  // 指定した GameId 順に並べ替えた新リストを返す(順序のみ入替え・各エントリの状態は不変)。集合不変を要求し、
  // 入力の順序集合が既存の GameId 集合と一致(過不足・重複なし)しなければ VALIDATION で拒否する。
  // さらに tier 不変条件を課す: 予定(scheduled)以外の進行エントリ(current/closing/finished/cancelled)は
  // 位置を固定し、順序を入替えられるのは scheduled 同士に限る。これにより「非 scheduled 同士の相対順序保存」と
  // 「tier 越境(非 scheduled を予定位置へ / 予定を非 scheduled 位置へ移動)の禁止」を同時に満たす。完了/進行中/
  // 中止済みの時系列を drag 操作で書き換える履歴改竄・時系列矛盾を集約不変条件として構造的に拒否する。
  reorder(
    orderedGameIds: readonly string[],
  ): Result<ProgressEntryList, AppError> {
    // 既存 GameId はブランド型だが集合比較は文字列として行う(入力は raw 文字列のため)。
    const existingIds: readonly string[] = this.entries.map(
      (entry) => entry.gameId,
    );
    const existingSet = new Set(existingIds);
    const isPermutation =
      orderedGameIds.length === this.entries.length &&
      new Set(orderedGameIds).size === orderedGameIds.length &&
      orderedGameIds.every((id) => existingSet.has(id));
    if (!isPermutation) {
      return err(
        appError('VALIDATION', '並べ替え対象の集合が既存と一致しません'),
      );
    }
    // tier 不変条件: 元が非 scheduled のエントリは新順序でも同位置に同一 GameId でなければならない。
    // この 1 条件が「非 scheduled 同士の相対順序保存」と「tier 越境禁止」を同時に表現し(入替え可能な位置は
    // scheduled 同士のみに残る)、集合一致は上で保証済みのため位置ごとの GameId 比較のみで判定できる。
    const tierViolated = this.entries.some(
      (entry, index) =>
        entry.status !== 'scheduled' &&
        orderedGameIds[index] !== existingIds[index],
    );
    if (tierViolated) {
      return err(
        appError(
          'VALIDATION',
          '予定(scheduled)以外の進行エントリは並べ替えできません(順序変更は予定エントリ間に限られます)',
        ),
      );
    }
    // 集合一致が保証されているため各 GameId は必ず1件命中する(undefined は除外して型を確定する)。
    const reordered = orderedGameIds.flatMap((id) => {
      const found = this.entries.find((entry) => entry.gameId === id);
      return found !== undefined ? [found] : [];
    });
    return ok(new ProgressEntryList(reordered));
  }

  // 順序保持のまま DTO 配列へ変換する(LiveSchedule の toSnapshot が内包する)。
  toSnapshot(): readonly ProgressEntryDTO[] {
    return this.entries.map((entry) => entry.toSnapshot());
  }
}
