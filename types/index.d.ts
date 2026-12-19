// Declares this plugin's state to the plugin contract. Only 'claude-code' may be augmented.
declare module 'claude-code' {
  interface PluginState {
    'tool-config': { tick: number; tab: string; filter: string; applied: string }
  }
}
