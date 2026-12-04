import js from '@eslint/js';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import functional from 'eslint-plugin-functional';
import importX from 'eslint-plugin-import-x';
import reactHooks from 'eslint-plugin-react-hooks';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import tseslint from 'typescript-eslint';

const MUTATING_ARRAY_METHODS = '^(push|pop|shift|unshift|splice|sort|reverse|fill)$';

export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      'coverage/**',
      'dist/**',
      '*.config.ts',
      '*.config.mjs',
    ],
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      ...tseslint.configs.strictTypeChecked,
      ...tseslint.configs.stylisticTypeChecked,
    ],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      functional,
      'import-x': importX,
      'react-hooks': reactHooks,
      'simple-import-sort': simpleImportSort,
    },
    settings: {
      'import-x/resolver-next': [
        createTypeScriptImportResolver({ project: './tsconfig.json' }),
      ],
      immutability: {
        overrides: [
          {
            type: /^(?:string|number) & (?:import\("[^"]*"\)\.)?\$brand<"[^"]*">$/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.)?\$?ZodType</u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.)?Mock(?:<|$)/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.)?\w*Mock(?:<|$)/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.)?(?:ReplicantLike|ReplicantValueStore)</u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.)?\w*(?:ReplicantLike|ReplicantValueStore)</u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.)?MutableRef</u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.)?(?:Registry|Gauge|Counter|Server|ELDHistogram)(?:<|$)/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^AbortSignal$/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.)?(?:Ajv|SchemaObject|LoadedSchema)(?:<|$)/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.)?(?:(?:sheets_v4\.)?Sheets|SheetsApiHandle)$/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.)?ErrorEvent$/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^Date$/u,
            to: 'ReadonlyDeep',
          },
          {
            // Node の binary buffer / TypedArray は本質的に mutable な外部型
            // (PCM 中継・AudioWorklet 再生の IO 境界で使う)。
            // Date / AbortSignal / Sheets と同様に immutability 検査上は ReadonlyDeep 扱いにする。
            type: /^(?:Buffer|Uint8Array|Float32Array)$/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.|React\.)?React(?:Element|Node)(?:<|$)/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.|React\.)?CSSProperties$/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.)?LucideIcon$/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.|React\.)?ForwardRefExoticComponent</u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.|React\.)?(?:Focus|Mouse)Event(?:<|$)/u,
            to: 'ReadonlyDeep',
          },
          {
            // WebSocket / MessagePort のイベント境界と AudioWorkletNode(BGM 音声経路)。
            // DOM API の外部型で本質的に mutable なため immutability 検査上は ReadonlyDeep 扱いにする。
            type: /^(?:MessageEvent(?:<|$)|MessagePort$|AudioWorkletNode$)/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:Button|Input|Select|Textarea)Props$/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.)?Drag(?:Start|End)Event$/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.)?RenderResult$/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.)?NodeCG\.ClientAPI(?:<|$)/u,
            to: 'ReadonlyDeep',
          },
          {
            type: /^(?:import\("[^"]*"\)\.)?NodeCG\.ServerAPI(?:<|$)/u,
            to: 'ReadonlyDeep',
          },
        ],
      },
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'react-hooks/set-state-in-effect': 'error',
      '@typescript-eslint/explicit-function-return-type': 'error',
      '@typescript-eslint/strict-boolean-expressions': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        {
          allowNumber: true,
          allowBoolean: false,
          allowNullish: false,
          allowAny: false,
        },
      ],
      '@typescript-eslint/no-useless-default-assignment': 'off',
      '@typescript-eslint/no-explicit-any': 'error',
      // as を禁止しているため、オブジェクトからキーを落とす手段は rest 分割代入しかない。
      // 落とすために束縛した兄弟変数まで未使用として咎めると、void などの無意味な参照で黙らせることになる。
      '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }],
      'functional/no-let': 'error',
      'functional/immutable-data': 'error',
      'functional/prefer-immutable-types': [
        'error',
        {
          enforcement: 'ReadonlyDeep',
          ignoreInferredTypes: true,
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "TSAsExpression:not([typeAnnotation.typeName.name='const'])",
          message:
            'as による型アサーションは禁止です。型ガード/絞り込みを使用してください(as const は可)。',
        },
        {
          selector: 'TSTypeAssertion',
          message:
            '<T> 形式の型アサーションは禁止です。型ガード/絞り込みを使用してください。',
        },
        {
          selector: `CallExpression[callee.property.name=/${MUTATING_ARRAY_METHODS}/]`,
          message:
            '破壊的な配列操作は禁止です。toSorted/toReversed/スプレッド構文などの非破壊APIを使用してください。',
        },
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['./*', '../*'],
              message: '相対 import は禁止です。@/ エイリアスを使用してください。',
            },
          ],
        },
      ],
      'simple-import-sort/exports': 'error',
      'import-x/no-duplicates': 'error',
      'import-x/order': [
        'error',
        {
          groups: ['builtin', 'external'],
          pathGroups: [
            {
              pattern: '@/**',
              group: 'external',
              position: 'after',
            },
          ],
          alphabetize: {
            order: 'asc',
          },
          'newlines-between': 'always',
        },
      ],
      'import-x/no-extraneous-dependencies': [
        'error',
        {
          devDependencies: [
            '**/*spec.[jt]s',
            '**/*.test.{ts,tsx}',
            '**/test-helpers.{ts,tsx}',
            'src/test/**/*.{ts,tsx}',
          ],
          optionalDependencies: false,
          peerDependencies: false,
        },
      ],
      'import-x/no-restricted-paths': [
        'error',
        {
          zones: [
            {
              target: './src/domain',
              from: ['./src/application', './src/infrastructure', './src/bundle'],
              message: 'domain 層は外側の層に依存できません。',
            },
            {
              target: './src/application',
              from: ['./src/infrastructure', './src/bundle'],
              message: 'application 層は infrastructure / bundle に依存できません。',
            },
            {
              target: './src/infrastructure',
              from: ['./src/bundle'],
              message: 'infrastructure 層は bundle に依存できません。',
            },
          ],
        },
      ],
    },
  },
  {
    name: 'credential-boundary-report',
    ignores: ['**/*.test.ts'],
    files: [
      'src/infrastructure/master-catalog/**/*.ts',
      'src/infrastructure/live-mirror/**/*.ts',
      'src/infrastructure/spotify/**/*.ts',
    ],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['./*', '../*'], message: '@/ エイリアスを使用してください。' },
          {
            group: ['@/infrastructure/error-reporting/**'],
            allowImportNames: ['reportSanitised', 'ErrorReportingDeps'],
            message: '資格情報を扱う境界では reportSanitised と依存型だけを import してください。',
          },
        ],
      }],
      'no-restricted-syntax': ['error',
        {
          selector: "TSAsExpression:not([typeAnnotation.typeName.name='const'])",
          message: '型アサーションは禁止です。絞り込みを使用してください。',
        },
        { selector: 'TSTypeAssertion', message: '型アサーションは禁止です。' },
        {
          selector: `CallExpression[callee.property.name=/${MUTATING_ARRAY_METHODS}/]`,
          message: '破壊的な配列操作は禁止です。',
        },
        {
          selector: ":matches(CallExpression[callee.name='reportSafely'], "
            + "CallExpression[callee.property.name='reportSafely'])",
          message: '資格情報を扱う境界では reportSanitised を使用してください。',
        },
        {
          selector: ":matches(MemberExpression[property.name='report'], MemberExpression[property.value='report'])",
          message: '資格情報を扱う境界では直接 report せず reportSanitised を使用してください。',
        },
      ],
    },
  },
);
