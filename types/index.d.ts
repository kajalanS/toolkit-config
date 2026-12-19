declare module 'tool-config' {
  export interface ToolConfigState {
    tick: number
    filter: 'all' | 'on' | 'off'
    tab: 'plugin' | 'skill' | 'mcp' | 'preset'
    applied: string
  }

  export interface Choice {
    plugins: string[]
    skills: string[]
    mcp: string[]
    presets?: string[]
    metadata?: {
      created: number
      lastModified?: number
      description?: string
    }
  }

  export interface Row {
    kind: 'plugin' | 'skill' | 'mcp'
    name: string
    on: boolean
    state: 'off' | 'on' | 'all'
    tag?: string
  }

  export type State = 'off' | 'on' | 'all'

  export interface Inventory {
    installed: string[]
    shadowed: string[]
    globalMcp: Record<string, unknown>
    libMcp: Record<string, unknown>
    libSkills: string[]
    globalSkills: string[]
  }

  export interface Cost {
    tokens: number
    hook?: boolean
    onDemand?: boolean
  }
}