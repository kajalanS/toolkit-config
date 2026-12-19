declare module 'claude-code' {
  export interface On {
    (event: string, handler: EventHandler): void
    (event: string, filter: Record<string, any>, handler: EventHandler): void
  }

  export interface Register {
    (on: On): void
  }

  export interface EngineInterface {
    ui: UI
    env: Env
    fs: FileSystem
    session: Session
    clock: Clock
    command: CommandRegistry
    mcp: McpRegistry
    process: Process
  }

  export type EventHandler = ($: EngineInterface, e: any, next: (e?: any) => Promise<any>) => Promise<any> | any

  export interface UI {
    open(specs: UIOpenSpec): Promise<{ isPlaced: boolean }>
    ask(question: string, options: AskOptions): Promise<string>
    toast(message: string): void
    invalidate(name: string): void
    resolve(e: any): Record<string, any>
  }

  export interface AskOptions {
    options: string[]
    header?: string
  }

  export interface UIOpenSpec {
    id: string
    title: string
    focus?: boolean
    closeOnEscape?: boolean
    component?: string
  }

  export interface Env {
    get(name: string): Promise<string | undefined>
  }

  export interface FileSystem {
    read(path: string): Promise<string>
    write(path: string, content: string): Promise<void>
    list(path: string): Promise<FileEntry[]>
    exists(path: string): Promise<boolean>
  }

  export interface FileEntry {
    name: string
    kind: 'file' | 'dir'
    isLink?: boolean
  }

  export interface Session {
    root(): Promise<string>
    usage(options: UsageOptions): Promise<UsageResult>
  }

  export interface UsageOptions {
    breakdown: string
  }

  export interface UsageResult {
    context: {
      breakdown?: {
        mcpTools?: Array<{ serverName: string; tokens: number; isLoaded: boolean }>
      }
    }
  }

  export interface Clock {
    after(ms: number, fn: () => void): void
  }

  export interface CommandRegistry {
    register(cmd: CommandSpec): void
  }

  export interface CommandSpec {
    name: string
    description: string
  }

  export interface McpRegistry {
    connect(name: string): Promise<McpConnectResult>
  }

  export interface McpConnectResult {
    isConnected: boolean
    reason?: string
    message?: string
  }

  export interface Process {
    run(argv: string[]): Promise<void>
  }

  export interface Atom<T> {
    get(): Promise<T>
    set(v: T | ((prev: T) => T)): void
  }

  export function atom<K extends string, V>(opts: { plugin: string; key: K }, defaultValue?: V): Atom<V>
  export function read<V>($: EngineInterface, A: Atom<V>): Promise<V>
  export function update<V>($: EngineInterface, A: Atom<V>, fn: (prev: V) => V): void
}