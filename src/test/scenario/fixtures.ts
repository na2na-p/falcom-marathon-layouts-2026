import type { MasterCatalogResult } from '@/application/master-catalog-source';
import { parseMasterRows } from '@/infrastructure/master-catalog/parse-master-rows';

type GameRow = {
  readonly title: string;
  readonly runners: string;
  readonly time: string;
  readonly category?: string;
  readonly estimate?: string;
  readonly prep?: string;
  readonly backup?: boolean;
};

export const gameRow = ({
  title,
  runners,
  time,
  category = 'Any%',
  estimate = '1:00',
  prep = '0:10',
  backup = false,
}: GameRow): readonly string[] => [
  title,
  category,
  'PC',
  estimate,
  prep,
  runners,
  '',
  backup ? 'バックアップ' : '',
  time,
];

// シートの時刻は固定値のため、再計算される画面の時刻には使わない。
export const endingRow = (time: string): readonly string[] => [
  'エンディング',
  '',
  '',
  '0:10',
  '0:10',
  '',
  '',
  '',
  time,
];

export const masterFromRows = (rows: readonly (readonly string[])[]): MasterCatalogResult => {
  const result = parseMasterRows(
    [
      [
        'ゲームタイトル',
        'カテゴリ',
        '機種',
        '予定時間',
        '準備時間',
        '走者',
        '解説者',
        '種別',
        '時間(JST)',
      ],
      ...rows,
    ],
    [],
  );
  if (!result.success) throw new Error(result.error.message);
  return result.data;
};

export const hoshiRow = gameRow({ title: 'レダ族の集落', runners: 'アドル', time: '2026/06/21 10:00' });
export const kazeRow = gameRow({ title: 'リモージュ', runners: 'ドギ', time: '2026/06/21 11:10' });
export const tsukiRow = gameRow({ title: 'カナン諸島', runners: 'オルハ', time: '2026/06/21 12:20' });
export const umiRow = gameRow({ title: 'エメラス工房', runners: 'イーシャ', time: '2026/06/21 13:30' });
export const backupRow = gameRow({
  title: '封印の洞窟',
  runners: 'テラ',
  time: '',
  category: '100%',
  backup: true,
});
export const dayOfChangesEndingRow = endingRow('2026/06/21 14:40');

export const basicMaster = (): MasterCatalogResult =>
  masterFromRows([
    gameRow({ title: 'レダ族の集落', runners: 'アドル', time: '2026/06/21 10:00' }),
    gameRow({
      title: 'リモージュ',
      runners: 'ドギ, ガッシュ',
      time: '2026/06/21 11:10',
    }),
    gameRow({
      title: 'カナン諸島',
      runners: 'オルハ',
      category: 'All Bosses',
      time: '2026/06/21 12:20',
    }),
    endingRow('2026/06/21 13:30'),
  ]);

export const displayMaster = (): MasterCatalogResult => {
  const result = parseMasterRows(
    [
      [
        'ゲームタイトル',
        'カテゴリ',
        '機種',
        '予定時間',
        '準備時間',
        '走者',
        '解説者',
        '種別',
        '時間(JST)',
        'アスペクト比',
      ],
      [...hoshiRow, '4:3'],
      [...kazeRow, '21:9'],
    ],
    [['アドル', '', 'twitch:adol,youtube:dogi']],
  );
  if (!result.success) throw new Error(result.error.message);
  return result.data;
};

export const negativePrepMaster = (): MasterCatalogResult => masterFromRows([
  hoshiRow,
  gameRow({ title: 'リモージュ', runners: 'ドギ', time: '2026/06/21 11:10', prep: '-0:10' }),
  tsukiRow,
]);
