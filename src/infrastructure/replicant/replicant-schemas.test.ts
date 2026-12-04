import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { SchemaObject } from 'ajv';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { Game } from '@/domain/game/game';
import { GameCatalog } from '@/domain/game/game-catalog';
import { createGameId } from '@/domain/game/game-id';
import { InfoBarSettings } from '@/domain/infobar/info-bar-settings';
import { createPerformerId } from '@/domain/performer/performer-id';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import { Run } from '@/domain/run/run';
import { createRunnerStatus, type RunnerStatus } from '@/domain/run/runner-status';
import { isOk } from '@/domain/shared/result';
import { createWallClockTime } from '@/domain/time/wall-clock-time';

// schemas/ はリポジトリルート直下(src/ の外)に配置されているため、
// テスト実行位置(import.meta.url)から相対解決する。@/ alias は src/ 配下にしか効かない。
const SCHEMAS_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../schemas',
);

// JSON Schema Draft-07 のため Ajv 標準クラス(draft-07 対応)を採用する。
// strict: false は許容語彙の広い schema を弾かないため。allErrors はテスト失敗時に違反箇所を網羅表示するため。
const buildAjv = (): Ajv => {
  const ajv = new Ajv({ strict: false, allErrors: true, useDefaults: false });
  addFormats(ajv);
  return ajv;
};

// Ajv の SchemaObject 型に Replicant schema 固有のキー($schema/default)を交差して、テスト側で型安全に
// 参照できるようにする。
type LoadedSchema = SchemaObject & {
  readonly $schema: string;
  readonly default: unknown;
};

const loadSchema = (name: string): LoadedSchema => {
  const filePath = resolve(SCHEMAS_DIR, `${name}.json`);
  const content = readFileSync(filePath, 'utf-8');
  const value: unknown = JSON.parse(content);
  return z.object({ $schema: z.string(), default: z.unknown() }).loose().parse(value);
};

const expectDefaultValidatesAgainstSchema = (schema: LoadedSchema): void => {
  const ajv = buildAjv();
  const validate = ajv.compile(schema);
  expect(schema.default).toBeDefined();
  const ok = validate(schema.default);
  expect(validate.errors ?? []).toEqual([]);
  expect(ok).toBe(true);
};

const SCHEMA_NAMES = readdirSync(SCHEMAS_DIR)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.slice(0, -5));

const expectSchemaAccepts = (name: string, value: unknown): void => {
  const validate = buildAjv().compile(loadSchema(name));
  expect(validate(value), `${name}: ${JSON.stringify(validate.errors)}`).toBe(true);
};

describe('Replicant Schemas', () => {
  it('Sentry 設定は空で無効になり、秘密値や余分なフィールドを受理しない', () => {
    const schema = loadSchema('sentryClientConfig');
    expect(schema.default).toStrictEqual({ dsn: '', environment: '', release: '' });
    const validate = buildAjv().compile(schema);
    expect(validate({ dsn: 'https://public@example.invalid/1', environment: 'staging', release: 'test' })).toBe(true);
    expect(validate({ dsn: '', environment: '', release: '', serverDsn: 'private' })).toBe(false);
    expect(validate({ dsn: '', environment: '' })).toBe(false);
  });

  describe('schema validity (Draft-07)', () => {
    it.each(SCHEMA_NAMES)(
      '%s.json は valid JSON Schema として compile できる',
      (name) => {
        const ajv = buildAjv();
        const schema = loadSchema(name);
        // compile が例外を投げない=Ajv が schema を valid と判定したことを示す。
        expect(() => ajv.compile(schema)).not.toThrow();
      },
    );

    it.each(SCHEMA_NAMES)(
      '%s.json は $schema を Draft-07 に固定している',
      (name) => {
        const schema = loadSchema(name);
        expect(schema.$schema).toBe('http://json-schema.org/draft-07/schema#');
      },
    );

    it.each(SCHEMA_NAMES)(
      '%s.json の default 値は schema を満たす',
      (name) => {
        expectDefaultValidatesAgainstSchema(loadSchema(name));
      },
    );
  });

  it('エンディングの値と null を受理し、不正な準備時間を拒否する', () => {
    const validate = buildAjv().compile(loadSchema('scheduleEnding'));
    expect(validate(null)).toBe(true);
    expect(validate({ title: 'エンディング', prepTimeSeconds: 600, estimateSeconds: 600, scheduledTime: '2026-06-21T12:00:00.000Z' })).toBe(true);
    expect(validate({ title: 'エンディング', prepTimeSeconds: -1, estimateSeconds: 600 })).toBe(false);
  });

  describe('gameCatalog.json (GameCatalogDTO)', () => {
    const buildGameCatalog = (defaultPrepSeconds = 300): GameCatalog => {
      const gameResult = Game.create({
        id: 'game-1',
        title: 'タイトル A',
        category: 'Any%',
        platform: 'PC',
        estimateSeconds: 3600,
        defaultPrepSeconds,
        performers: [
          {
            id: 'p-1',
            displayName: '走者甲',
            role: 'runner',
            x: '@dummy_runner',
          },
          {
            id: 'p-2',
            displayName: '解説乙',
            role: 'commentator',
          },
        ],
      });
      expect(isOk(gameResult)).toBe(true);
      if (!isOk(gameResult)) throw new Error('unreachable');
      const catalogResult = GameCatalog.create([gameResult.data]);
      expect(isOk(catalogResult)).toBe(true);
      if (!isOk(catalogResult)) throw new Error('unreachable');
      return catalogResult.data;
    };

    it('実 GameCatalog の toSnapshot 出力が schema を満たす', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('gameCatalog'));
      const snapshot = buildGameCatalog().toSnapshot();
      const ok = validate(snapshot);
      expect(validate.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
    });

    it.each([-600, -1, 0])('既定準備時間 %i 秒の実カタログを受理する', (seconds) => {
      const catalog = buildGameCatalog(seconds);

      const snapshot = catalog.toSnapshot();

      expectSchemaAccepts('gameCatalog', snapshot);
    });

    it('GameId が空文字のゲームは schema 違反として弾く', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('gameCatalog'));
      const invalid = {
        games: [
          {
            id: '',
            title: 'タイトル',
            estimateSeconds: 60,
            defaultPrepSeconds: 0,
            performers: [
              {
                id: 'p-1',
                displayName: '走者',
                role: 'runner',
              },
            ],
          },
        ],
      };
      expect(validate(invalid)).toBe(false);
    });

    it('未知フィールドは additionalProperties:false で弾く', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('gameCatalog'));
      const withExtra = {
        games: [],
        unknown: 'value',
      };
      expect(validate(withExtra)).toBe(false);
    });
  });

  describe('liveSchedule.json (LiveScheduleDTO)', () => {
    const buildLiveSchedule = (): LiveSchedule => {
      const result = LiveSchedule.create({
        entries: [
          {
            gameId: 'game-1',
            status: 'scheduled',
            scheduledStartTime: '2026-06-21T10:00:00.000Z',
            prepTimeSeconds: 300,
          },
          {
            gameId: 'game-2',
            status: 'finished',
            actualStartTime: '2026-06-21T09:00:00.000Z',
            completedAt: '2026-06-21T09:30:00.000Z',
            finalElapsedSeconds: 1800,
            runnerResults: [
              { performerId: 'p-1', finishTimeSeconds: 1800 },
            ],
          },
        ],
      });
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) throw new Error('unreachable');
      return result.data;
    };

    it('実 LiveSchedule の toSnapshot 出力が schema を満たす', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('liveSchedule'));
      const snapshot = buildLiveSchedule().toSnapshot();
      const ok = validate(snapshot);
      expect(validate.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
    });

    it('未知の ProgressStatus(列挙外)は schema 違反', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('liveSchedule'));
      const invalid = {
        entries: [{ gameId: 'g-1', status: 'unknown' }],
      };
      expect(validate(invalid)).toBe(false);
    });

    it('overrideScheduledTime フィールド(DTO に存在)を許容する', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('liveSchedule'));
      const data = {
        entries: [
          {
            gameId: 'g-1',
            status: 'scheduled',
            scheduledStartTime: '2026-06-21T10:00:00.000Z',
            overrideScheduledTime: '2026-06-21T10:00:00.000Z',
          },
        ],
      };
      expect(validate(data)).toBe(true);
    });

    it('completedAt フィールド(ISO 8601)を許容する', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('liveSchedule'));
      const data = {
        entries: [
          {
            gameId: 'g-1',
            status: 'closing',
            actualStartTime: '2026-06-21T09:00:00.000Z',
            completedAt: '2026-06-21T09:30:00.000Z',
          },
        ],
      };
      expect(validate(data)).toBe(true);
    });

    it('completedAt が date-time 形式でない場合は schema 違反', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('liveSchedule'));
      const invalid = {
        entries: [
          {
            gameId: 'g-1',
            status: 'closing',
            actualStartTime: '2026-06-21T09:00:00.000Z',
            completedAt: 'not-an-iso',
          },
        ],
      };
      expect(validate(invalid)).toBe(false);
    });
  });

  // runScheduleView は single/race 用の進行凍結ビュー。liveSchedule の複製として運用するため、
  // 両 schema の構造が完全一致であることを固定する。将来 liveSchedule に field を足して複製側を
  // 忘れると、projector の発行が NodeCG の schema 検証で握り潰され、凍結ビューが永久に古いまま
  // 配信される事故が起きる。その回帰を lock-in する。
  describe('runScheduleView.json は liveSchedule.json の複製(構造一致契約)', () => {
    // properties(entries.items まで含む部分木)/ required / additionalProperties を安全に取り出す
    // (SchemaObject の index が any のため zod で unknown として抜き出し unsafe-any を避ける)。
    const identityShape = z.object({
      additionalProperties: z.unknown(),
      required: z.unknown(),
      properties: z.unknown(),
    });

    it('properties / required / additionalProperties が liveSchedule と完全一致する', () => {
      const live = identityShape.parse(loadSchema('liveSchedule'));
      const view = identityShape.parse(loadSchema('runScheduleView'));
      expect(view.properties).toEqual(live.properties);
      expect(view.required).toEqual(live.required);
      expect(view.additionalProperties).toEqual(live.additionalProperties);
    });
  });

  it('待機予定のエントリは liveSchedule と同じ全フィールドを受け入れる', () => {
    const live = z.object({
      properties: z.object({ entries: z.object({ items: z.unknown() }) }),
    }).parse(loadSchema('liveSchedule'));
    const view = z.object({
      properties: z.object({ upcomingEntries: z.object({ items: z.unknown() }) }),
    }).parse(loadSchema('waitingScheduleView'));

    expect(view.properties.upcomingEntries.items).toEqual(live.properties.entries.items);
  });

  describe('activeRun.json (RunDTO ラッパ)', () => {
    const buildRun = (): Run => {
      const gameIdResult = createGameId('game-1');
      const performerIdResult = createPerformerId('p-1');
      const nowResult = createWallClockTime('2026-06-21T10:00:00.000Z');
      expect(isOk(gameIdResult)).toBe(true);
      expect(isOk(performerIdResult)).toBe(true);
      expect(isOk(nowResult)).toBe(true);
      if (!isOk(gameIdResult) || !isOk(performerIdResult) || !isOk(nowResult)) {
        throw new Error('unreachable');
      }
      const created = Run.create(gameIdResult.data, [
        performerIdResult.data,
      ]);
      expect(isOk(created)).toBe(true);
      if (!isOk(created)) throw new Error('unreachable');
      const startResult = created.data.start(nowResult.data);
      expect(isOk(startResult)).toBe(true);
      if (!isOk(startResult)) throw new Error('unreachable');
      return startResult.data;
    };

    it('走なし(run=null)の default が schema を満たす', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('activeRun'));
      expect(validate({ run: null })).toBe(true);
    });

    it('実 Run(Start 済み)の toSnapshot を {run: ...} でラップして schema を満たす', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('activeRun'));
      const snapshot = { run: buildRun().toSnapshot() };
      const ok = validate(snapshot);
      expect(validate.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
    });

    it.each(['', '   '])(
      'リタイア理由が空欄(%j)の Run も toSnapshot が schema を満たす',
      (reason) => {
        const forfeitAt = createWallClockTime('2026-06-21T10:05:00.000Z');
        const performerId = createPerformerId('p-1');
        if (!isOk(forfeitAt) || !isOk(performerId)) throw new Error('unreachable');
        const forfeited = buildRun().forfeitRunner(performerId.data, reason, forfeitAt.data);
        expect(isOk(forfeited)).toBe(true);
        if (!isOk(forfeited)) throw new Error('unreachable');
        const ajv = buildAjv();
        const validate = ajv.compile(loadSchema('activeRun'));
        const ok = validate({ run: forfeited.data.toSnapshot() });
        expect(validate.errors ?? []).toEqual([]);
        expect(ok).toBe(true);
      },
    );

    it('リタイア理由は 200 文字まで受理し 201 文字は schema 違反', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('activeRun'));
      const withReason = (reason: string): unknown => ({
        run: {
          gameId: 'g-1',
          correctionOffsetSeconds: 0,
          runnerStates: [
            {
              performerId: 'p-1',
              status: 'forfeit',
              pausedAccumulationSeconds: 0,
              forfeitResult: { reason },
            },
          ],
        },
      });
      expect(validate(withReason('あ'.repeat(200)))).toBe(true);
      expect(validate(withReason('あ'.repeat(201)))).toBe(false);
    });

    it('correctionOffsetSeconds の負値を許容する(手修正補正)', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('activeRun'));
      const data = {
        run: {
          gameId: 'g-1',
          correctionOffsetSeconds: -5,
          runnerStates: [{ performerId: 'p-1', status: 'running', pausedAccumulationSeconds: 0 }],
        },
      };
      expect(validate(data)).toBe(true);
    });

    it('走者状態が空の Run を schema が拒否する', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('activeRun'));
      const invalid = {
        run: {
          gameId: 'g-1',
          correctionOffsetSeconds: 0,
          runnerStates: [],
        },
      };
      expect(validate(invalid)).toBe(false);
    });
  });

  describe('infoBarSettings.json (InfoBarSettingsDTO)', () => {
    it('parallel モードの実 InfoBarSettings が schema を満たす', () => {
      const result = InfoBarSettings.create(['告知 A', '告知 B'], 'parallel');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) throw new Error('unreachable');
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('infoBarSettings'));
      const ok = validate(result.data.toSnapshot());
      expect(validate.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
    });

    it('rotation モードかつ rotationIntervalSeconds 設定の InfoBarSettings が schema を満たす', () => {
      const result = InfoBarSettings.create(['告知'], 'rotation', 10);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) throw new Error('unreachable');
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('infoBarSettings'));
      const ok = validate(result.data.toSnapshot());
      expect(validate.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
    });

    it('rotationIntervalSeconds=0 は schema 違反(正の整数のみ)', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('infoBarSettings'));
      const invalid = {
        items: ['x'],
        displayMode: 'rotation',
        rotationIntervalSeconds: 0,
      };
      expect(validate(invalid)).toBe(false);
    });

    it('実装と一致した displayMode 列挙(parallel/rotation)を強制する', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('infoBarSettings'));
      const invalid = { items: [], displayMode: 'unknown-mode' };
      expect(validate(invalid)).toBe(false);
    });
  });

  describe('layoutDisplaySettings.json', () => {
    it('showDate:true / false ともに schema を満たす', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('layoutDisplaySettings'));
      expect(validate({ showDate: true })).toBe(true);
      expect(validate({ showDate: false })).toBe(true);
    });

    it('showDate が boolean 以外は schema 違反', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('layoutDisplaySettings'));
      expect(validate({ showDate: 'on' })).toBe(false);
    });
  });

  describe('bgmPlaybackModes.json', () => {
    it('ループとシャッフルを既定で有効にし、両方の boolean を要求する', () => {
      const schema = loadSchema('bgmPlaybackModes');
      const validate = buildAjv().compile(schema);
      expect(schema.default).toEqual({ repeat: true, shuffle: true });
      expect(validate({ repeat: false, shuffle: true })).toBe(true);
      expect(validate({ repeat: true })).toBe(false);
      expect(validate({ repeat: true, shuffle: true, extra: true })).toBe(false);
    });
  });

  describe('bgmBarFrameOnly.json (楽曲表記バーの枠だけ表示スイッチ)', () => {
    it('enabled:true / false ともに schema を満たす', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('bgmBarFrameOnly'));
      expect(validate({ enabled: true })).toBe(true);
      expect(validate({ enabled: false })).toBe(true);
    });

    it('既定は OFF(enabled:false)', () => {
      expect(loadSchema('bgmBarFrameOnly').default).toEqual({
        enabled: false,
      });
    });

    it('enabled が boolean 以外 / 欠落 / 未知フィールドは schema 違反', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('bgmBarFrameOnly'));
      expect(validate({ enabled: 'on' })).toBe(false);
      expect(validate({})).toBe(false);
      expect(validate({ enabled: true, unknown: 1 })).toBe(false);
    });
  });

  describe('currentGameId.json (射影)', () => {
    it('gameId:null と非空文字列の両方が schema を満たす', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('currentGameId'));
      expect(validate({ gameId: null })).toBe(true);
      expect(validate({ gameId: 'game-42' })).toBe(true);
    });

    it('gameId 空文字は schema 違反', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('currentGameId'));
      expect(validate({ gameId: '' })).toBe(false);
    });
  });

  describe('qrCodes.json (QR コード URL 2 件設定)', () => {
    it('left/right とも空文字は schema を満たす(未設定=非表示は graphics 側の描画規約)', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('qrCodes'));
      expect(validate({ left: '', right: '' })).toBe(true);
    });

    it('左右に任意 URL 文字列を入れても schema を満たす(URL 形式制約は graphics 側で別判断)', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('qrCodes'));
      expect(
        validate({
          left: 'https://horaro.org/example-event/schedule',
          right: 'https://x.com/example_event',
        }),
      ).toBe(true);
    });

    it('left or right が欠落 / 非文字列は schema 違反', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('qrCodes'));
      expect(validate({ left: 'x' })).toBe(false);
      expect(validate({ left: 1, right: '' })).toBe(false);
    });
  });

  describe('timerDisplay.json (経過秒射影)', () => {
    it('走中の表示用射影が schema を満たす', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('timerDisplay'));
      const data = {
        gameId: 'game-1',
        elapsedSeconds: 120,
        status: 'running',
      };
      expect(validate(data)).toBe(true);
    });

    it('elapsedSeconds 負値は schema 違反(非負整数のみ)', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('timerDisplay'));
      const invalid = {
        gameId: 'game-1',
        elapsedSeconds: -1,
        status: 'running',
      };
      expect(validate(invalid)).toBe(false);
    });

    // status は domain の RunnerStatus からの派生値。schema enum が domain とドリフトすると、
    // 走者が終端状態 (finished/forfeit) になった瞬間に Replicant 書込が schema 検証で必ず失敗する。
    // 両者の完全一致を lock-in してドリフト再発を防ぐ。
    it('status enum は domain の RunnerStatus の選択肢と完全一致する', () => {
      const statusEnumShape = z.object({
        properties: z.object({
          status: z.object({ enum: z.array(z.string()) }),
        }),
      });
      const parsed = statusEnumShape.parse(loadSchema('timerDisplay'));
      const statuses: Readonly<Record<RunnerStatus, true>> = {
        notStarted: true, running: true, paused: true, finished: true, forfeit: true,
      };
      expect(parsed.properties.status.enum).toEqual(Object.keys(statuses));
      Object.keys(statuses).forEach((status) => {
        expect(createRunnerStatus(status).success).toBe(true);
      });
    });

    it('終端状態 (finished/forfeit) の射影が schema を満たす', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('timerDisplay'));
      const finished = {
        gameId: 'game-1',
        elapsedSeconds: 5400,
        status: 'finished',
      };
      const forfeit = {
        gameId: 'game-1',
        elapsedSeconds: 300,
        status: 'forfeit',
      };
      expect(validate(finished)).toBe(true);
      expect(validate(forfeit)).toBe(true);
    });

    it('stopped など列挙外の値は schema 違反', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('timerDisplay'));
      const legacyStopped = {
        gameId: null,
        elapsedSeconds: 0,
        status: 'stopped',
      };
      const unknown = {
        gameId: null,
        elapsedSeconds: 0,
        status: 'unknown-status',
      };
      expect(validate(legacyStopped)).toBe(false);
      expect(validate(unknown)).toBe(false);
    });
  });

  describe('準備時間の整数秒と手動上書き', () => {
    it('liveSchedule.json: overridePrepTimeSeconds 負値は schema 受理(前倒し調整の正当表現)', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('liveSchedule'));
      const data = {
        entries: [
          {
            gameId: 'g-1',
            status: 'scheduled',
            scheduledStartTime: '2026-06-21T10:00:00.000Z',
            prepTimeSeconds: 300,
            overridePrepTimeSeconds: -60,
          },
        ],
      };
      const ok = validate(data);
      expect(validate.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
    });

    it('liveSchedule.json: overridePrepTimeSeconds 非整数は schema 違反(秒は整数)', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('liveSchedule'));
      const invalid = {
        entries: [
          {
            gameId: 'g-1',
            status: 'scheduled',
            overridePrepTimeSeconds: 1.5,
          },
        ],
      };
      expect(validate(invalid)).toBe(false);
    });

    it('gameCatalog.json: defaultPrepSeconds 非整数は schema 違反(秒は整数)', () => {
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('gameCatalog'));
      const invalid = {
        games: [
          {
            id: 'game-1',
            title: 'タイトル',
            estimateSeconds: 60,
            defaultPrepSeconds: 1.5,
            performers: [
              { id: 'p-1', displayName: '走者', role: 'runner' },
            ],
          },
        ],
      };
      expect(validate(invalid)).toBe(false);
    });
  });

  describe('進行エントリの永続化境界', () => {
    it('finished エントリ(完了吸収値あり)の toSnapshot が liveSchedule schema を満たす', () => {
      const liveSchedule = LiveSchedule.create({
        entries: [
          {
            gameId: 'game-1',
            status: 'finished',
            actualStartTime: '2026-06-21T09:00:00.000Z',
            finalElapsedSeconds: 1234,
            runnerResults: [{ performerId: 'p-1', finishTimeSeconds: 1234 }],
          },
        ],
      });
      expect(isOk(liveSchedule)).toBe(true);
      if (!isOk(liveSchedule)) throw new Error('unreachable');
      const ajv = buildAjv();
      const validate = ajv.compile(loadSchema('liveSchedule'));
      const ok = validate(liveSchedule.data.toSnapshot());
      expect(validate.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
    });
  });
});
