export const importModeLabel = (mode: 'diff' | 'replace'): string =>
  mode === 'diff' ? '変更分追加' : '全部入れ替え';
