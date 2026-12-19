// Pure-logic tests for toolkit-config. Only 'claude-code/testing' and ./register are imported, as the
// plugin harness requires. Tests that need files or UI build their own small fake engine ($).
import { expect, test } from 'claude-code/testing'
import {
  type Choice, asChoice, classifyProject, cmdSafe, costLabel, detectProjectType, detectWorkflow, diagnose, duplicateGroups,
  duplicateLosers, enabledBySettings, formatDoctor, governedServer, isSpare, listingCost, localSettings, mainFromGitFile,
  mcpCosts, merge, pluginMarket, pluginName, prefixGroups, register, renamePreset, resetCaches, resolvePluginIds, sameChoice,
  shadowedBy, stateOf, step, suggestPreset, toolServer, unresolvedPlugins, workflowPluginIds
} from './register'

// ---- fixtures modelled on a real ~/.claude/plugins folder
const INSTALLED = [
  'superpowers@claude-plugins-official', 'superpowers@inline',
  'context7@claude-plugins-official', 'context7@inline',
  'remember@claude-plugins-official', 'remember@inline',
  'claude-mem@thedotmack', 'claude-mem@inline',
  'csharp-lsp@claude-plugins-official', 'dinoctor@dinoctor',
  'unity@unity-agent-plugin', 'context-mode@context-mode',
  'claude-security-plugin@anthropic-plugin-directory'
]
const NO_INLINE = INSTALLED.filter(i => !i.endsWith('@inline'))

// ---- a small fake engine with Windows-style paths: enough for the plugin's file access and prompts
type Fake = { $: any; files: Record<string, string>; toasts: string[]; opened: string[] }
const fake = (files: Record<string, string>, root: string, answers: Record<string, string> = {}): Fake => {
  resetCaches()
  const toasts: string[] = []
  const opened: string[] = []
  const kids = (dir: string) => {
    const seen = new Map<string, string>()
    for (const p of Object.keys(files)) {
      if (!p.startsWith(dir + '\\')) continue
      const [first, ...rest] = p.slice(dir.length + 1).split('\\')
      seen.set(first as string, rest.length ? 'dir' : 'file')
    }
    return seen
  }
  const $ = {
    session: { root: async () => root, usage: async () => { throw new Error('n/a') } },
    env: { get: async (n: string) => (n === 'USERPROFILE' ? 'C:\\h' : undefined) },
    fs: {
      read: async (p: string) => { if (!(p in files)) throw new Error('ENOENT'); return files[p] },
      write: async (p: string, t: string) => { files[p] = t },
      mkdir: async () => {},
      exists: async (p: string) => p in files || kids(p).size > 0,
      list: async (p: string) => { const k = kids(p); if (!k.size) throw new Error('ENOENT'); return [...k].map(([name, kind]) => ({ name, kind })) }
    },
    ui: {
      toast: (m: string) => { toasts.push(m) },
      invalidate: () => {},
      open: async (o: { id: string }) => { opened.push(o.id); return { isPlaced: true } },
      resolve: () => ({ Box: 'Box', Text: 'Text', Button: 'Button' }),
      ask: async (_q: string, o: { header?: string; options?: string[] }) => answers[o.header ?? ''] ?? o.options?.[0] ?? ''
    },
    process: { run: async () => ({}) },
    clock: { after: () => {} }
  }
  return { $, files, toasts, opened }
}

// ---- regressions in the original code
test('mcp rows step through off, on, all, off (this used to index "mcps")', () => {
  const E: Choice = { plugins: [], skills: [], mcp: [] }
  let c = E, d = E
  expect(stateOf('mcp', 'x', c, d)).toBe('off')
  ;[c, d] = step('mcp', 'x', c, d)
  expect([stateOf('mcp', 'x', c, d), c.mcp, d.mcp]).toEqual(['on', ['x'], []])
  ;[c, d] = step('mcp', 'x', c, d)
  expect([stateOf('mcp', 'x', c, d), c.mcp, d.mcp]).toEqual(['all', [], ['x']])
  ;[c, d] = step('mcp', 'x', c, d)
  expect([stateOf('mcp', 'x', c, d), c.mcp, d.mcp]).toEqual(['off', [], []])
})

test('merge accepts partial choices and keeps metadata', () => {
  expect(merge({ plugins: ['a'], skills: [], mcp: ['x'] }, { plugins: ['a', 'b'], skills: ['s'], mcp: ['h'] }))
    .toEqual({ plugins: ['a', 'b'], skills: ['s'], mcp: ['x', 'h'] })
  const m = merge({ plugins: ['a'], metadata: { created: 100, description: 'p' } }, { skills: ['s1'], metadata: { created: 200, lastModified: 150 } })
  expect(m.mcp).toEqual([])
  expect(m.metadata).toEqual({ created: 100, description: 'p', lastModified: 150 })
})

test('project settings only change what the toolkit decides', () => {
  const inv = { installed: ['a@m', 'b@m'], shadowed: [] as string[], globalSkills: ['g1', 'g2'], libMcp: { ctx: {}, pw: {} } }
  const existing = {
    permissions: { allow: ['Bash(ls)'] },
    enabledPlugins: { 'other@x': true, 'b@m': true },
    skillOverrides: { g1: 'off', mine: 'name-only' },
    enabledMcpjsonServers: ['pw', 'own']
  }
  expect(localSettings(existing, inv as any, { plugins: ['a@m'], skills: ['g1'], mcp: ['ctx'] })).toEqual({
    permissions: { allow: ['Bash(ls)'] },
    enabledPlugins: { 'other@x': true, 'a@m': true, 'b@m': false },
    skillOverrides: { mine: 'name-only', g2: 'off' },
    enabledMcpjsonServers: ['own', 'ctx']
  })
  expect(localSettings({}, inv as any, { plugins: [], skills: [], mcp: [] })).toEqual({
    enabledPlugins: { 'a@m': false, 'b@m': false },
    skillOverrides: { g1: 'off', g2: 'off' }
  })
})

test('shadowed plugins stay off even if a saved choice lists them', () => {
  const inv = { installed: ['a@m'], shadowed: ['context7@m'], globalSkills: [] as string[], libMcp: { context7: {} } }
  expect(localSettings({}, inv as any, { plugins: ['a@m', 'context7@m'], skills: [], mcp: ['context7'] }).enabledPlugins)
    .toEqual({ 'a@m': true, 'context7@m': false })
  expect(shadowedBy('context7@claude-plugins-official', ['context7'])).toBe(true)
  expect(shadowedBy('superpowers@claude-plugins-official', ['context7'])).toBe(false)
})

test('helpers keep working', () => {
  expect(sameChoice({ plugins: ['b', 'a'], skills: [], mcp: [] }, { plugins: ['a', 'b'], skills: [], mcp: [] })).toBe(true)
  expect(toolServer('mcp__browsermcp__browser')).toBe('browsermcp')
  expect(isSpare('C:\\u\\.c', 'C:\\u\\.c\\spares\\x')).toBe(true)
  expect(governedServer('plugin_context7_context7', ['context7'])).toBe('context7')
  expect(governedServer('notcontext7', ['context7'])).toBe(undefined)
  expect(enabledBySettings(['a@m', 'b@m'], { enabledPlugins: { 'a@m': true, 'b@m': true } }, { enabledPlugins: { 'b@m': false } })).toEqual(['a@m'])
  expect(asChoice({ plugins: { 'a@m': true }, mcp: [] })).toBe(undefined)
  expect(cmdSafe(['cmd', '/c', 'rmdir', 'C:\\work\\R&D\\x'])).toBe(false)
  expect(mainFromGitFile('gitdir: //evil/share/.git/worktrees/x')).toBe(undefined)
  const d = 'x'.repeat(91)
  expect(listingCost('---\ndescription: ' + d + '\n---\n', 'p:abc')).toBe(25)
  const c = mcpCosts([{ serverName: 'ctx', tokens: 700, isLoaded: false }, { serverName: 'ctx', tokens: 800, isLoaded: false }])
  expect(costLabel(c['ctx'])).toBe(' · ~1.5k when used')
})

// ---- duplicate plugins
test('plugin ids split into name and marketplace', () => {
  expect(pluginName('claude-mem@thedotmack')).toBe('claude-mem')
  expect(pluginMarket('claude-mem@thedotmack')).toBe('thedotmack')
  expect(pluginMarket('bare')).toBe('')
})

test('the official copy wins, inline loses, named marketplaces sit between', () => {
  const g = duplicateGroups(INSTALLED)
  expect(Object.keys(g).sort()).toEqual(['claude-mem', 'context7', 'remember', 'superpowers'])
  expect(g['superpowers']).toEqual(['superpowers@claude-plugins-official', 'superpowers@inline'])
  expect(g['claude-mem']).toEqual(['claude-mem@thedotmack', 'claude-mem@inline'])
  expect(duplicateLosers(INSTALLED).sort()).toEqual(['claude-mem@inline', 'context7@inline', 'remember@inline', 'superpowers@inline'])
  expect(duplicateLosers(['a@inline', 'a@mine'], ['inline'])).toEqual(['a@mine'])
})

test('bare names resolve to the best installed copy', () => {
  expect(resolvePluginIds(INSTALLED, ['superpowers', 'csharp-lsp'])).toEqual(['superpowers@claude-plugins-official', 'csharp-lsp@claude-plugins-official'])
  expect(resolvePluginIds(INSTALLED, ['claude-security'])).toEqual(['claude-security-plugin@anthropic-plugin-directory'])
  expect(resolvePluginIds(INSTALLED, ['context'])).toEqual(['context-mode@context-mode'])
  expect(resolvePluginIds(['a-one@m', 'a-two@m'], ['a'])).toEqual([])
  expect(resolvePluginIds(INSTALLED, ['x@y'])).toEqual(['x@y'])
  expect(unresolvedPlugins(INSTALLED, ['superpowers', 'nope', 'x@y'])).toEqual(['nope'])
})

// ---- project detection
test('project classification', () => {
  const f = (...n: string[]) => new Set(n)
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

test('detectProjectType identifies Flutter projects', async () => {
  const { $ } = fake({ 'C:\\my-flutter-app\\pubspec.yaml': 'name: my_app\nflutter:\n  uses-material-design: true\n' }, 'C:\\my-flutter-app')
  expect(await detectProjectType($)).toBe('flutter')
})

test('detectProjectType identifies Node.js projects from package.json', async () => {
  const { $ } = fake({ 'C:\\my-node-app\\package.json': JSON.stringify({ name: 'my-app', dependencies: { react: '^18.0.0' } }) }, 'C:\\my-node-app')
  expect(await detectProjectType($)).toBe('nodejs')
})

test('detectProjectType checks Unity before package.json', async () => {
  const { $ } = fake({ 'C:\\u\\ProjectSettings\\ProjectVersion.txt': 'm_EditorVersion: 6000.0', 'C:\\u\\package.json': '{}' }, 'C:\\u')
  expect(await detectProjectType($)).toBe('unity')
})

// ---- presets
test('renamePreset renames an existing preset and handles overwrites', async () => {
  const lib = 'C:\\h\\.claude-toolkit\\'
  const old: Choice = { plugins: ['a@m', 'b@m'], skills: ['s1'], mcp: ['ctx'] }
  const { $, files } = fake({
    [lib + 'projects.json']: '{}',
    [lib + 'presets.json']: JSON.stringify({ 'old-preset': old, existing: { plugins: [], skills: [], mcp: [] } })
  }, 'C:\\proj', { 'Rename Preset': 'new-preset', 'Overwrite?': 'Yes' })

  expect(await renamePreset($, 'old-preset', old)).toBe(true)
  const after = JSON.parse(files[lib + 'presets.json'] ?? '{}')
  expect(after['new-preset']).toEqual(old)
  expect(after['old-preset']).toBe(undefined)
  expect(after['existing']).toBeDefined()
})

test('renamePreset returns false for a preset that does not exist', async () => {
  const lib = 'C:\\h\\.claude-toolkit\\'
  const { $, files } = fake({ [lib + 'presets.json']: '{}' }, 'C:\\proj')
  expect(await renamePreset($, 'nonexistent', { plugins: [], skills: [], mcp: [] })).toBe(false)
  expect(files[lib + 'presets.json']).toBe('{}')
})

test('suggestPreset applies recommendations for a known project type', async () => {
  const lib = 'C:\\h\\.claude-toolkit\\'
  const { $, files } = fake({
    [lib + 'projects.json']: '{}',
    [lib + 'presets.json']: '{}',
    'C:\\proj\\pubspec.yaml': 'name: test\nflutter:\n'
  }, 'C:\\proj', { 'AI Tool Suggestions': 'Apply Recommendations' })
  const result = await suggestPreset($)
  expect(result?.applied).toBe(true)
  expect(result?.recommendations.skills.includes('explain-code')).toBe(true)
  expect(Object.keys(JSON.parse(files[lib + 'presets.json'] ?? '{}')).includes('suggested: Flutter/Dart mobile/web application')).toBe(true)
})

test('suggestPreset resolves plugin names to installed ids', async () => {
  const lib = 'C:\\h\\.claude-toolkit\\'
  const { $ } = fake({
    [lib + 'projects.json']: '{}',
    [lib + 'presets.json']: '{}',
    'C:\\h\\.claude\\plugins\\installed_plugins.json': JSON.stringify({ plugins: { 'csharp-lsp@claude-plugins-official': [], 'csharp-lsp@inline': [] } }),
    'C:\\proj\\App.csproj': '<Project/>'
  }, 'C:\\proj', { 'AI Tool Suggestions': 'Customize' })
  const result = await suggestPreset($)
  expect(result?.applied).toBe(false)
  expect(result?.recommendations.plugins).toEqual(['csharp-lsp@claude-plugins-official'])
})

// ---- workflows
const wf = (m: string) => detectWorkflow(m)?.workflow ?? null

test('a message maps to the workflow it is about', () => {
  expect(wf("Let's brainstorm ideas for a new save system")).toBe('brainstorming')
  expect(wf('this crashes with a stack trace on startup')).toBe('debug')
  expect(wf('please review this code for security issues')).toBe('review')
  expect(wf('implement the login endpoint and add tests')).toBe('implementation')
  expect(wf('research how other engines compare on serialization')).toBe('research')
})

test('weak signals say nothing', () => {
  expect(wf('hi')).toBe(null)
  expect(wf('thanks, that looks good')).toBe(null)
  expect(wf('what time is it')).toBe(null)
})

test('confidence grows with the evidence and is capped', () => {
  const a = detectWorkflow('brainstorm')?.confidence ?? 0
  const b = detectWorkflow('brainstorm ideas and explore design options and a plan')?.confidence ?? 0
  expect(b > a).toBe(true)
  expect(b <= 0.95).toBe(true)
})

test('workflows map to installed plugins only', () => {
  expect(workflowPluginIds(NO_INLINE, 'brainstorming')).toEqual(['superpowers@claude-plugins-official'])
  expect(workflowPluginIds(['context7@claude-plugins-official'], 'review')).toEqual([])
})

// ---- doctor
const marketplaces = ['claude-plugins-official', 'compound-engineering-plugin', 'dinoctor', 'egm', 'gqy-plugins', 'lmbad0202-academic-research-skills', 'local-mods', 'obsidian-skills', 'project-toolkit-local', 'thedotmack', 'ui-ux-pro-max-skill', 'unity-agent-plugin']
const cache = ['anthropic-plugin-directory', 'claude-plugins-official', 'context-mode', 'thedotmack', 'temp_git_1797592152055_cr638n', 'temp_git_1797592152063_ajn7fm', 'unity-agent-plugin', 'old-leftover']
const data = ['superpowers-claude-plugins-official', 'superpowers-inline', 'claude-mem-thedotmack', 'claude-mem-inline', 'csharp-lsp-claude-plugins-official', 'context-mode-context-mode', 'unity-unity-agent-plugin', 'dinoctor-dinoctor', 'remember-inline', 'workflow-toolkit-anthropic-plugin-directory', 'orphan-data']

test('the doctor finds the clutter', () => {
  const r = diagnose({ installed: INSTALLED, marketplaces, cache, data })
  expect(r.staleTemp).toEqual(['temp_git_1797592152055_cr638n', 'temp_git_1797592152063_ajn7fm'])
  expect(r.unusedMarketplaces.includes('lmbad0202-academic-research-skills')).toBe(true)
  expect(r.unusedMarketplaces.includes('thedotmack')).toBe(false)
  expect(r.orphanCache).toEqual(['old-leftover'])
  expect(r.orphanData.includes('orphan-data')).toBe(true)
  expect(r.orphanData.includes('workflow-toolkit-anthropic-plugin-directory')).toBe(true)
  expect(r.orphanData.includes('claude-mem-inline')).toBe(false)
  expect(Object.keys(r.duplicates).length).toBe(4)
})

test('skill bundles group by prefix with their cost', () => {
  const names = [...Array.from({ length: 6 }, (_, i) => 'gws-' + i), ...Array.from({ length: 5 }, (_, i) => 'recipe-' + i), 'csharp-a', 'csharp-b', 'hono', 'docx']
  const tokens = Object.fromEntries(names.map(n => [n, 100]))
  expect(prefixGroups(names, tokens)).toEqual([{ prefix: 'gws', count: 6, tokens: 600 }, { prefix: 'recipe', count: 5, tokens: 500 }])
})

test('the report names the fixes and says it changes nothing', () => {
  const text = formatDoctor(diagnose({ installed: INSTALLED, marketplaces, cache, data }))
  expect(text.includes('nothing was changed')).toBe(true)
  expect(text.includes('keep superpowers@claude-plugins-official; remove superpowers@inline')).toBe(true)
  expect(text.includes('/plugin marketplace remove lmbad0202-academic-research-skills')).toBe(true)
  expect(text.includes('Back these up before deleting')).toBe(true)
})

test('/tool-config-doctor works end to end', async () => {
  const H = 'C:\\h\\.claude\\'
  const { $ } = fake({
    [H + 'plugins\\installed_plugins.json']: JSON.stringify({ plugins: Object.fromEntries(INSTALLED.map(i => [i, []])) }),
    [H + 'plugins\\marketplaces\\dinoctor\\x']: '', [H + 'plugins\\marketplaces\\egm\\x']: '',
    [H + 'plugins\\cache\\temp_git_1_abc\\x']: '',
    [H + 'plugins\\data\\ghost-data\\x']: '',
    ...Object.fromEntries(Array.from({ length: 5 }, (_, i) => [H + 'skills\\gws-' + i + '\\SKILL.md', '---\ndescription: ' + 'y'.repeat(60) + '\n---\n']))
  }, 'C:\\proj')
  const handlers: { filter?: any; fn: Function }[] = []
  ;(register as any)((_event: string, a: any, b?: any) => handlers.push(b ? { filter: a, fn: b } : { fn: a }))
  const doctor = handlers.find(h => h.filter?.command === 'tool-config-doctor')
  expect(doctor).toBeDefined()
  const out = await doctor!.fn($, {})
  expect(out.text.includes('Duplicate plugins: 4')).toBe(true)
  expect(out.text.includes('cache/temp_git_*): 1')).toBe(true)
  expect(out.text.includes('egm')).toBe(true)
  expect(out.text.includes('ghost-data')).toBe(true)
  expect(out.text.includes('gws-*  5 skills, ~')).toBe(true)
})

// ---- the side panel (these would have caught "nothing to show yet")
const collect = () => {
  const handlers: { event: string; filter?: any; fn: Function }[] = []
  ;(register as any)((event: string, a: any, b?: any) => handlers.push(b ? { event, filter: a, fn: b } : { event, fn: a }))
  return handlers
}

test('the pane /tool-config opens is a pane the render handler answers', async () => {
  const H = 'C:\\h\\.claude\\'
  const { $, opened } = fake({
    [H + 'plugins\\installed_plugins.json']: JSON.stringify({ plugins: { 'tool-config@toolkit-config': [] } }),
    'C:\\proj\\x': ''
  }, 'C:\\proj')
  const handlers = collect()
  const open = handlers.find(h => h.filter?.command === 'tool-config')
  const render = handlers.find(h => h.event === 'ui.render')
  expect(open).toBeDefined()
  expect(render).toBeDefined()

  const out = await open!.fn($, {})
  expect(out.text).toBe('Tool Config opened.')
  expect(opened.length).toBe(1)
  // the host draws the pane by asking the plugin whose name is the pane id
  expect(opened[0]).toBe('tool-config')
  const wanted = render!.filter?.requestId
  expect(wanted === undefined || wanted === opened[0]).toBe(true)
  expect(render!.filter?.component).toBe('Pane')
})

test('the panel draws something for every tab', async () => {
  ;(globalThis as any).h = (type: unknown, props: unknown, ...kids: unknown[]) => ({ type, props, kids })
  ;(globalThis as any).Fragment = 'Fragment'
  const H = 'C:\\h\\.claude\\'
  const { $ } = fake({
    [H + 'plugins\\installed_plugins.json']: JSON.stringify({ plugins: { 'superpowers@claude-plugins-official': [], 'csharp-lsp@claude-plugins-official': [] } }),
    [H + 'skills\\docx\\SKILL.md']: '---\ndescription: word docs\n---\n',
    'C:\\h\\.claude-toolkit\\presets.json': JSON.stringify({ unity: { plugins: ['csharp-lsp'], skills: ['docx'], mcp: [] } }),
    'C:\\proj\\x': ''
  }, 'C:\\proj')
  const render = collect().find(x => x.event === 'ui.render')!
  const out: any = await render.fn($, { component: 'Pane', requestId: 'tool-config', props: {} })
  expect(out).toBeDefined()
  expect(out.type).toBe('Box')
})

test('the doctor counts this plugin\'s own marketplace as in use', async () => {
  const H = 'C:\\h\\.claude\\'
  const { $ } = fake({
    [H + 'plugins\\installed_plugins.json']: JSON.stringify({ plugins: { 'tool-config@toolkit-config': [] } }),
    [H + 'plugins\\marketplaces\\toolkit-config\\x']: '',
    [H + 'plugins\\cache\\toolkit-config\\x']: '',
    [H + 'plugins\\data\\tool-config-toolkit-config\\x']: ''
  }, 'C:\\proj')
  const doctor = collect().find(h => h.filter?.command === 'tool-config-doctor')!
  const text: string = (await doctor.fn($, {})).text
  expect(text.includes('Marketplaces with no installed plugin: none')).toBe(true)
  expect(text.includes('Cache folders no installed plugin uses: none')).toBe(true)
  expect(text.includes('Plugin data folders with no installed owner: none')).toBe(true)
})

test('the unity preset finds the unity plugin, and you choose which copy wins', () => {
  const both = ['unity@claude-plugins-official', 'unity@unity-agent-plugin', 'csharp-lsp@claude-plugins-official']
  expect(resolvePluginIds(both, ['unity', 'csharp-lsp'])).toEqual(['unity@claude-plugins-official', 'csharp-lsp@claude-plugins-official'])
  expect(resolvePluginIds(both, ['unity', 'csharp-lsp'], ['unity-agent-plugin', 'claude-plugins-official']))
    .toEqual(['unity@unity-agent-plugin', 'csharp-lsp@claude-plugins-official'])
  expect(duplicateLosers(both, ['unity-agent-plugin', 'claude-plugins-official'])).toEqual(['unity@claude-plugins-official'])
  // the old name matches nothing, which is how the preset silently lost the plugin
  expect(resolvePluginIds(both, ['unity-agent-plugin'])).toEqual([])
})
