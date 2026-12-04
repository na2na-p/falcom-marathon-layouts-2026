// 意図的に可変な内部状態を 1 スロットに閉じ込めるための可変参照セル
// (lifecycle component の setInterval ハンドル / change ハンドラ / dispose フラグ、
// テストの in-memory fixture や観察ログ等)。let 禁止に沿って再代入を current への
// 代入 1 点に集約し、書込は functional/immutable-data の eslint-disable で局所許可する。
// 深い immutability 検査からは settings.immutability の override で除外する。
export type MutableRef<T> = { current: T };
