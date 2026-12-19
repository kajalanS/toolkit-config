// The plugin panel uses JSX with components supplied by the runtime ($.ui.resolve),
// so only the factory names need declaring for typechecking.
declare function h(type: unknown, props?: unknown, ...children: unknown[]): unknown
declare const Fragment: unknown
declare namespace JSX {
  type Element = unknown
  interface IntrinsicElements { [name: string]: unknown }
}
