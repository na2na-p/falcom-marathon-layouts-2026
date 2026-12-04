// eslint-disable-next-line functional/prefer-immutable-types -- 型引数は再帰的に readonly 化されるため、generic 自体の可変性を検査できない。
export type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly (infer Value)[]
    ? readonly DeepReadonly<Value>[]
    : T extends object
      ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
      : T;
