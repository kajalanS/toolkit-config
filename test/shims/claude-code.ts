// Minimal stand-in for the 'claude-code' runtime module so the pure logic in
// hooks/register.tsx can be tested with plain vitest (npm test).
export const atom = <V,>(_opts: unknown, def?: V) => {
  let v = def as V
  return {
    get: async () => v,
    set: (x: V | ((prev: V) => V)) => { v = typeof x === 'function' ? (x as (p: V) => V)(v) : x }
  }
}
export const read = async (_$: unknown, a: { get(): Promise<unknown> }) => a.get()
export const update = (_$: unknown, a: { set(f: (p: any) => any): void }, fn: (p: any) => any) => a.set(fn)
