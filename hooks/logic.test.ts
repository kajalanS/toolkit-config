// Runs with plain vitest (npm test). Covers the pure logic and an end-to-end
// run of the doctor command against an in-memory filesystem.
import { describe, expect, test } from 'vitest'
import {
  type Choice, asChoice, classifyProject, cmdSafe, costLabel, detectProjectType, detectWorkflow, diagnose, duplicateGroups,
  duplicateLosers, enabledBySettings, formatDoctor, governedServer, isSpare, listingCost, localSettings, mainFromGitFile,
  mcpCosts, merge, pluginMarket, pluginName, prefixGroups, register, resolvePluginIds, sameChoice, shadowedBy, stateOf,
  step, toolServer, unresolvedPlugins, workflowPluginIds
} from './register'

// ---- fixtures modelled on a real ~/.claude/plugins folder
const INSTALLED = [
  'superpowers@claude-plugins-official', 'superpowers@inline',
  'context7@claude-plugins-official', 'context7@inline',
  'remember@claude-plugins-official', 'remember@inline',
  'claude-mem@thedotmack', 'claude-mem@inline',
  'csharp-lsp@claude-plugins-official', 'dinoctor@dinoctor',
  'unity-agent-plugin@unity-agent-plugin', 'context-mode@context-mode',
  'claude-security-plugin@anthropic-plugin-directory'
]

describe('regressions in the original code', () => {
  test('mcp rows step through off -> on -> all -> off (was indexing "mcps")', () => {
    const E: Choice = { plugins: [], skills: [], mcp: [] }
    let c = E, d = E
    expect(stateOf('mcp', 'x', c, d)).toBe('off')
    ;[c, d] = step('mcp', 'x', c, d); expect([stateOf('mcp', 'x', c, d), c.mcp, d.mcp]).toEqual(['on', ['x'], []])
    ;[c, d] = step('mcp', 'x', c, d); expect([stateOf('mcp', 'x', c, d), c.mcp, d.mcp]).toEqual(['all', [], ['x']])
    ;[c, d] = step('mcp', 'x', c, d); expect([stateOf('mcp', 'x', c, d), c.mcp, d.mcp]).toEqual(['off', [], []])
  })

  test('merge accepts partial choices and keeps metadata', () => {
    expect(merge({ plugins: ['a'], skills: [], mcp: ['x'] }, { plugins: ['a', 'b'], skills: ['s'], mcp: ['h'] }))
      .toEqual({ plugins: ['a', 'b'], skills: ['s'], mcp: ['x', 'h'] })
    const m = merge({ plugins: ['a'], metadata: { created: 100, description: 'p' } }, { skills: ['s1'], metadata: { created: 200, lastModified: 150 } })
    expect(m.mcp).toEqual([])
    expect(m.metadata).toEqual({ created: 100, description: 'p', lastModified: 150 })
  })

  test('old-format choices are ignored, new ones kept', () => {
    expect(asChoice({ plugins: { 'a@m': true }, mcp: [] })).toBe(undefined)
    expect(asChoice({ plugins: ['a@m'] })).toEqual({ plugins: ['a@m'], skills: [], mcp: [] })
  })

  test('project settings only change what the toolkit decides', () => {
    const inv = { installed: ['a@m', 'b@m'], shadowed: [] as string[], globalSkills: ['g1', 'g2'], libMcp: { ctx: {}, pw: {} } }
    const existing = {
      permissions: { allow: ['Bash(ls)'] },
      enabledPlugins: { 'other@x': true, 'b@m': true },
      skillOverrides: { g1: 'off', mine: 'name-only' },
      enabledMcpjsonServers: ['pw', 'own']
    }
    expect(localSettings(existing, inv, { plugins: ['a@m'], skills: ['g1'], mcp: ['ctx'] })).toEqual({
      permissions: { allow: ['Bash(ls)'] },
      enabledPlugins: { 'other@x': true, 'a@m': true, 'b@m': false },
      skillOverrides: { mine: 'name-only', g2: 'off' },
      enabledMcpjsonServers: ['own', 'ctx']
    })
    expect(localSettings({}, inv, { plugins: [], skills: [], mcp: [] })).toEqual({
      enabledPlugins: { 'a@m': false, 'b@m': false },
      skillOverrides: { g1: 'off', g2: 'off' }
    })
  })

  test('shadowed plugins stay off even if a saved choice lists them', () => {
    const inv = { installed: ['a@m'], shadowed: ['context7@m'], globalSkills: [], libMcp: { context7: {} } }
    expect(localSettings({}, inv, { plugins: ['a@m', 'context7@m'], skills: [], mcp: ['context7'] }).enabledPlugins)
      .toEqual({ 'a@m': true, 'context7@m': false })
    expect(shadowedBy('context7@claude-plugins-official', ['context7'])).toBe(true)
    expect(shadowedBy('superpowers@claude-plugins-official', ['context7'])).toBe(false)
  })
})

describe('helpers that already existed', () => {
  test('misc', () => {
    expect(sameChoice({ plugins: ['b', 'a'], skills: [], mcp: [] }, { plugins: ['a', 'b'], skills: [], mcp: [] })).toBe(true)
    expect(toolServer('mcp__browsermcp__browser')).toBe('browsermcp')
    expect(toolServer('Bash')).toBe(undefined)
    expect(isSpare('C:\\u\\.c', 'C:\\u\\.c\\spares\\x')).toBe(true)
    expect(isSpare('C:\\u\\.c', 'C:\\u\\work\\app')).toBe(false)
    expect(governedServer('plugin_context7_context7', ['context7'])).toBe('context7')
    expect(governedServer('notcontext7', ['context7'])).toBe(undefined)
    expect(enabledBySettings(['a@m', 'b@m'], { enabledPlugins: { 'a@m': true, 'b@m': true } }, { enabledPlugins: { 'b@m': false } })).toEqual(['a@m'])
  })

  test('cmdSafe blocks shell metacharacters', () => {
    expect(cmdSafe(['cmd', '/c', 'rmdir', 'C:\\work\\R&D\\x'])).toBe(false)
    expect(cmdSafe(['cmd', '/c', 'mklink', '/J', 'C:\\My Work (new)\\x', 'C:\\lib\\x'])).toBe(true)
  })

  test('worktree paths', () => {
    expect(mainFromGitFile('gitdir: C:/work/web/.git/worktrees/eager\n')).toBe('C:\\work\\web')
    expect(mainFromGitFile('gitdir: //evil/share/.git/worktrees/x')).toBe(undefined)
    expect(mainFromGitFile('gitdir: C:/a/../b/.git/worktrees/x')).toBe(undefined)
  })

  test('token costs', () => {
    const d = 'x'.repeat(91)
    expect(listingCost('---\ndescription: ' + d + '\n---\n', 'p:abc')).toBe(25)
    expect(listingCost('---\ndescription: ' + d + '\ndisable-model-invocation: true\n---\n', 'a')).toBe(0)
    const c = mcpCosts([{ serverName: 'ctx', tokens: 700, isLoaded: false }, { serverName: 'ctx', tokens: 800, isLoaded: false }])
    expect(costLabel(c.ctx)).toBe(' · ~1.5k when used')
  })
})

describe('duplicate plugins', () => {
  test('ids split into name and marketplace', () => {
    expect(pluginName('claude-mem@thedotmack')).toBe('claude-mem')
    expect(pluginMarket('claude-mem@thedotmack')).toBe('thedotmack')
    expect(pluginMarket('bare')).toBe('')
  })

  test('the official copy wins, "inline" loses, named marketplaces sit between', () => {
    const g = duplicateGroups(INSTALLED)
    expect(Object.keys(g).sort()).toEqual(['claude-mem', 'context7', 'remember', 'superpowers'])
    expect(g.superpowers).toEqual(['superpowers@claude-plugins-official', 'superpowers@inline'])
    expect(g['claude-mem']).toEqual(['claude-mem@thedotmack', 'claude-mem@inline'])
    expect(duplicateLosers(INSTALLED).sort()).toEqual(['claude-mem@inline', 'context7@inline', 'remember@inline', 'superpowers@inline'])
  })

  test('preferred marketplaces are configurable', () => {
    expect(duplicateLosers(['a@inline', 'a@mine'], ['inline'])).toEqual(['a@mine'])
  })

  test('bare names resolve to the best installed copy; prefix names fall back', () => {
    expect(resolvePluginIds(INSTALLED, ['superpowers', 'csharp-lsp'])).toEqual(['superpowers@claude-plugins-official', 'csharp-lsp@claude-plugins-official'])
    expect(resolvePluginIds(INSTALLED, ['claude-security'])).toEqual(['claude-security-plugin@anthropic-plugin-directory'])
    expect(resolvePluginIds(INSTALLED, ['context'])).toEqual(['context-mode@context-mode']) // only one name starts with "context-"
    expect(resolvePluginIds(['a-one@m', 'a-two@m'], ['a'])).toEqual([]) // ambiguous prefix: pick nothing
    expect(resolvePluginIds(INSTALLED, ['x@y'])).toEqual(['x@y'])
    expect(unresolvedPlugins(INSTALLED, ['superpowers', 'nope', 'x@y'])).toEqual(['nope'])
  })
})

describe('project detection', () => {
  const f = (...n: string[]) => new Set(n)
  test('classification', () => {
    expect(classifyProject(f('ProjectSettings/ProjectVersion.txt', 'package.json'), {})).toBe('unity')
    expect(classifyProject(f('pubspec.yaml'), { pubspec: 'name: a\nflutter:\n  uses-material-design: true' })).toBe('flutter')
    expect(classifyProject(f('pubspec.yaml'), { pubspec: 'name: a\n' })).toBe('dart')
    expect(classifyProject(f('package.json'), { packageJson: JSON.stringify({ devDependencies: { next: '15' } }) })).toBe('nextjs')
    expect(classifyProject(f('package.json'), { packageJson: JSON.stringify({ dependencies: { 'react-native': '1' } }) })).toBe('react-native')
    expect(classifyProject(f('package.json'), { packageJson: 'not json' })).toBe('nodejs')
    expect(classifyProject(f('App.sln', 'App.csproj'), {})).toBe('csharp')
    expect(classifyProject(f('requirements.txt'), {})).toBe('python')
    expect(classifyProject(f(), {})).toBe('unknown')
  })

  test('detectProjectType reads the folder through the engine', async () => {
    const files: Record<string, string> = { 'C:\\g\\pubspec.yaml': 'name: g\nflutter:\n' }
    expect(await detectProjectType(fake(files, 'C:\\g'))).toBe('flutter')
    const unity: Record<string, string> = { 'C:\\u\\ProjectSettings\\ProjectVersion.txt': 'm_EditorVersion: 6000.0', 'C:\\u\\package.json': '{}' }
    expect(await detectProjectType(fake(unity, 'C:\\u'))).toBe('unity')
  })
})

describe('workflow detection', () => {
  const wf = (m: string) => detectWorkflow(m)?.workflow ?? null
  test('picks the workflow a message is about', () => {
    expect(wf("Let's brainstorm ideas for a new save system")).toBe('brainstorming')
    expect(wf('this crashes with a stack trace on startup')).toBe('debug')
    expect(wf('please review this code for security issues')).toBe('review')
    expect(wf('implement the login endpoint and add tests')).toBe('implementation')
    expect(wf('research how other engines compare on serialization')).toBe('research')
  })
  test('stays quiet on weak signals', () => {
    expect(wf('hi')).toBe(null)
    expect(wf('thanks, that looks good')).toBe(null)
    expect(wf('what time is it')).toBe(null)
  })
  test('confidence grows with the evidence and is capped', () => {
    const a = detectWorkflow('brainstorm')!.confidence
    const b = detectWorkflow('brainstorm ideas and explore design options and a plan')!.confidence
    expect(b).toBeGreaterThan(a)
    expect(b).toBeLessThanOrEqual(0.95)
  })
  test('workflows map to installed plugins only', () => {
    expect(workflowPluginIds(INSTALLED.filter(i => !i.endsWith('@inline')), 'brainstorming')).toEqual(['superpowers@claude-plugins-official'])
    expect(workflowPluginIds(['context7@claude-plugins-official'], 'review')).toEqual([])
  })
})

describe('doctor', () => {
  // names taken from the folders on the machine this was built for
  const marketplaces = ['claude-plugins-official', 'compound-engineering-plugin', 'dinoctor', 'egm', 'gqy-plugins', 'lmbad0202-academic-research-skills', 'local-mods', 'obsidian-skills', 'project-toolkit-local', 'thedotmack', 'ui-ux-pro-max-skill', 'unity-agent-plugin']
  const cache = ['anthropic-plugin-directory', 'claude-plugins-official', 'context-mode', 'thedotmack', 'temp_git_1797592152055_cr638n', 'temp_git_1797592152063_ajn7fm', 'unity-agent-plugin', 'old-leftover']
  const data = ['superpowers-claude-plugins-official', 'superpowers-inline', 'claude-mem-thedotmack', 'claude-mem-inline', 'csharp-lsp-claude-plugins-official', 'context-mode-context-mode', 'unity-unity-agent-plugin', 'dinoctor-dinoctor', 'remember-inline', 'workflow-toolkit-anthropic-plugin-directory', 'orphan-data']

  test('finds the clutter', () => {
    const r = diagnose({ installed: INSTALLED, marketplaces, cache, data })
    expect(r.staleTemp).toEqual(['temp_git_1797592152055_cr638n', 'temp_git_1797592152063_ajn7fm'])
    expect(r.unusedMarketplaces).toContain('lmbad0202-academic-research-skills')
    expect(r.unusedMarketplaces).not.toContain('thedotmack')
    expect(r.orphanCache).toEqual(['old-leftover'])
    expect(r.orphanData).toEqual(expect.arrayContaining(['orphan-data', 'workflow-toolkit-anthropic-plugin-directory']))
    expect(r.orphanData).not.toContain('claude-mem-inline') // still owned by claude-mem@inline
    expect(Object.keys(r.duplicates)).toHaveLength(4)
  })

  test('groups skill bundles by prefix and sums their cost', () => {
    const names = [...Array.from({ length: 6 }, (_, i) => 'gws-' + i), ...Array.from({ length: 5 }, (_, i) => 'recipe-' + i), 'csharp-a', 'csharp-b', 'hono', 'docx']
    const tokens = Object.fromEntries(names.map(n => [n, 100]))
    expect(prefixGroups(names, tokens)).toEqual([{ prefix: 'gws', count: 6, tokens: 600 }, { prefix: 'recipe', count: 5, tokens: 500 }])
  })

  test('the report names fixes and says it changes nothing', () => {
    const text = formatDoctor(diagnose({ installed: INSTALLED, marketplaces, cache, data }))
    expect(text).toContain('nothing was changed')
    expect(text).toContain('keep superpowers@claude-plugins-official; remove superpowers@inline')
    expect(text).toContain('/plugin marketplace remove lmbad0202-academic-research-skills')
    expect(text).toContain('Back these up before deleting')
  })

  test('/tool-config-doctor works end to end', async () => {
    const H = 'C:\\h\\.claude\\'
    const files: Record<string, string> = {
      [H + 'plugins\\installed_plugins.json']: JSON.stringify({ plugins: Object.fromEntries(INSTALLED.map(i => [i, []])) }),
      [H + 'plugins\\marketplaces\\dinoctor\\x']: '', [H + 'plugins\\marketplaces\\egm\\x']: '',
      [H + 'plugins\\cache\\temp_git_1_abc\\x']: '',
      [H + 'plugins\\data\\ghost-data\\x']: '',
      ...Object.fromEntries(Array.from({ length: 5 }, (_, i) => [H + 'skills\\gws-' + i + '\\SKILL.md', '---\ndescription: ' + 'y'.repeat(60) + '\n---\n']))
    }
    const handlers: { event: string; filter?: any; fn: Function }[] = []
    register(((event: string, a: any, b?: any) => handlers.push(b ? { event, filter: a, fn: b } : { event, fn: a })) as any)
    const doctor = handlers.find(h => h.filter?.command === 'tool-config-doctor')!
    const out = await doctor.fn(fake(files, 'C:\\proj'), {})
    expect(out.text).toContain('Duplicate plugins: 4')
    expect(out.text).toContain('cache/temp_git_*): 1')
    expect(out.text).toContain('egm')
    expect(out.text).toContain('ghost-data')
    expect(out.text).toContain('gws-*  5 skills, ~')
  })
})

// ---- in-memory engine ($) with Windows-style paths, enough for the plugin's file access
function fake(files: Record<string, string>, root: string): any {
  const kids = (dir: string) => {
    const seen = new Map<string, 'file' | 'dir'>()
    for (const p of Object.keys(files)) {
      if (!p.startsWith(dir + '\\')) continue
      const [first, ...rest] = p.slice(dir.length + 1).split('\\')
      seen.set(first!, rest.length ? 'dir' : 'file')
    }
    return seen
  }
  return {
    session: { root: async () => root, usage: async () => { throw new Error('none') } },
    env: { get: async (n: string) => (n === 'USERPROFILE' ? 'C:\\h' : undefined) },
    fs: {
      read: async (p: string) => { if (!(p in files)) throw new Error('ENOENT'); return files[p] },
      write: async (p: string, t: string) => { files[p] = t },
      exists: async (p: string) => p in files || kids(p).size > 0,
      list: async (p: string) => { const k = kids(p); if (!k.size) throw new Error('ENOENT'); return [...k].map(([name, kind]) => ({ name, kind })) }
    },
    ui: { toast: () => {}, ask: async () => '', invalidate: () => {} },
    process: { run: async () => {} },
    clock: { after: () => {} }
  }
}
