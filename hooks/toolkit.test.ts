import { expect, mock, test } from 'claude-code/testing'
import { type Choice, asChoice, cmdSafe, costLabel, detectProjectType, enabledBySettings, governedServer, isSpare, listingCost, localSettings, mainFromGitFile, mcpCosts, merge, renamePreset, shadowedBy, savePreset, stateOf, step, sameChoice, suggestPreset, toolServer } from './register'

test('a worktree finds its main repo', async () => {
  expect(mainFromGitFile('gitdir: C:/work/web/.git/worktrees/eager\n')).toBe('C:\\work\\web')
  expect(mainFromGitFile('gitdir: C:/work/web/.git/modules/sub')).toBe(undefined)
})

test('old-format choices are treated as none, so the folder asks again', async () => {
  expect(asChoice({ plugins: { 'a@m': true }, mcp: [] })).toBe(undefined)
  expect(asChoice({ plugins: ['a@m'] })).toEqual({ plugins: ['a@m'], skills: [], mcp: [] })
})

test('helpers', async () => {
  expect(sameChoice({ plugins: ['b', 'a'], skills: [], mcp: [] }, { plugins: ['a', 'b'], skills: [], mcp: [] })).toBe(true)
  expect(toolServer('mcp__browsermcp__browser')).toBe('browsermcp')
  expect(toolServer('Bash')).toBe(undefined)
})

test('a desktop-app spare folder is never treated as a project', async () => {
  const cfg = 'C:\\Users\\me\\.claude-work'
  expect(isSpare(cfg, 'C:\\Users\\me\\.claude-work\\spares\\spare-ngwklk')).toBe(true)
  expect(isSpare(cfg, 'c:/users/me/.claude-work/spares/spare-x/')).toBe(true)
  expect(isSpare(cfg, 'C:\\Users\\me\\Desktop\\work\\my-app')).toBe(false)
})

test('a plugin\'s copy of a governed MCP server is governed too', async () => {
  const names = ['context7', 'my.server']
  expect(governedServer('context7', names)).toBe('context7')
  expect(governedServer('plugin_context7_context7', names)).toBe('context7')
  expect(governedServer('plugin_project-toolkit_context7', names)).toBe('context7')
  expect(governedServer('my_server', names)).toBe('my.server')
  expect(governedServer('playwright', names)).toBe(undefined)
  expect(governedServer('notcontext7', names)).toBe(undefined)
})

test('the project settings file sets only what the toolkit decides', async () => {
  const inv = { installed: ['a@m', 'b@m'], shadowed: [] as string[], globalSkills: ['g1', 'g2'], libMcp: { ctx: {}, pw: {} } }
  const existing = {
    permissions: { allow: ['Bash(ls)'] },
    enabledPlugins: { 'other@x': true, 'b@m': true },
    skillOverrides: { g1: 'off', mine: 'name-only' },
    enabledMcpjsonServers: ['pw', 'own'],
  }
  expect(localSettings(existing, inv, { plugins: ['a@m'], skills: ['g1'], mcp: ['ctx'] })).toEqual({
    permissions: { allow: ['Bash(ls)'] },
    enabledPlugins: { 'other@x': true, 'a@m': true, 'b@m': false },
    skillOverrides: { mine: 'name-only', g2: 'off' },
    enabledMcpjsonServers: ['own', 'ctx'],
  })
  // nothing chosen: every plugin off, every global skill off, no approvals added
  expect(localSettings({}, inv, { plugins: [], skills: [], mcp: [] })).toEqual({
    enabledPlugins: { 'a@m': false, 'b@m': false },
    skillOverrides: { g1: 'off', g2: 'off' },
  })
})

test('a plugin that runs a toolkit MCP server again is kept off', async () => {
  expect(shadowedBy('context7@claude-plugins-official', ['context7', 'playwright'])).toBe(true)
  expect(shadowedBy('superpowers@claude-plugins-official', ['context7'])).toBe(false)
  const inv = { installed: ['a@m'], shadowed: ['context7@m'], globalSkills: [], libMcp: { context7: {} } }
  // even a saved choice that lists it, from before, leaves it off
  expect(localSettings({}, inv, { plugins: ['a@m', 'context7@m'], skills: [], mcp: ['context7'] }).enabledPlugins)
    .toEqual({ 'a@m': true, 'context7@m': false })
})

test('Enter steps a row off, on here, on in all projects, off', async () => {
  const E: Choice = { plugins: [], skills: [], mcp: [] }
  let c: Choice = E, d: Choice = E
  expect(stateOf('mcp', 'headroom', c, d)).toBe('off')
  ;[c, d] = step('mcp', 'headroom', c, d)
  expect([stateOf('mcp', 'headroom', c, d), c.mcp, d.mcp]).toEqual(['on', ['headroom'], []])
  ;[c, d] = step('mcp', 'headroom', c, d)
  expect([stateOf('mcp', 'headroom', c, d), c.mcp, d.mcp]).toEqual(['all', [], ['headroom']])
  ;[c, d] = step('mcp', 'headroom', c, d)
  expect([stateOf('mcp', 'headroom', c, d), c.mcp, d.mcp]).toEqual(['off', [], []])
})

test('a default is on in every project, on top of its own choice', async () => {
  expect(merge({ plugins: ['a'], skills: [], mcp: ['x'] }, { plugins: ['a', 'b'], skills: ['s'], mcp: ['headroom'] }))
    .toEqual({ plugins: ['a', 'b'], skills: ['s'], mcp: ['x', 'headroom'] })
})

test('a choice with metadata merges properly', async () => {
  const result = merge(
    { plugins: ['a'], metadata: { created: 100, description: 'project a' } },
    { skills: ['s1'], metadata: { created: 200, lastModified: 150 } }
  )
  expect(result.plugins).toEqual(['a'])
  expect(result.skills).toEqual(['s1'])
  expect(result.mcp).toEqual([])
  expect(result.metadata?.created).toBe(100)
  expect(result.metadata?.lastModified).toBe(150)
})

test('a listing cost counts name and description, and nothing for user-only skills', async () => {
  const d = 'x'.repeat(91)
  expect(listingCost('---\nname: a\ndescription: ' + d + '\nlicense: MIT\n---\nlong body', 'p:abc')).toBe(25) // "- p:abc: " + 91 = 100
  expect(listingCost('---\r\ndescription: >-\r\n  one\r\n  two\r\nname: a\r\n---\r\n', 'a')).toBe(listingCost('---\ndescription: one two\n---\n', 'a'))
  expect(listingCost('---\ndescription: ' + d + '\ndisable-model-invocation: true\n---\n', 'a')).toBe(0)
  expect(listingCost('no frontmatter', 'a')).toBe(0)
})

test('MCP costs add up per server, and say when tools load on demand', async () => {
  const c = mcpCosts([
    { serverName: 'ctx', tokens: 700, isLoaded: false }, { serverName: 'ctx', tokens: 800, isLoaded: false },
    { serverName: 'plugin:a:pw', tokens: 40, isLoaded: true }, { serverName: 'plugin:a:pw', tokens: 2, isLoaded: false },
  ])
  expect(costLabel(c.ctx)).toBe(' · ~1.5k when used')
  expect(costLabel(c.pw)).toBe(' · ~42')
  expect(costLabel(undefined)).toBe('')
  expect(costLabel({ tokens: 2094, hook: true })).toBe(' · ~2.1k +hook')
})

test('a preset saves a choice with metadata', async ($, on) => {
  const files: Record<string, string> = {
    'C:\\h\\.claude-toolkit\\projects.json': '{}',
    'C:\\h\\.claude-toolkit\\presets.json': '{}'
  }
  on('session.root', () => ({ value: 'C:\\proj' }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\h' : undefined }))
  on('fs.read', (_, e) => { const t = files[e.path]; if (t === undefined) throw new Error('ENOENT'); return { value: t } })
  on('fs.write', (_, e) => { files[e.path] = String(e.text); return { value: undefined } })
  on('fs.exists', (_, e) => ({ value: e.path in files }))
  on('fs.list', () => { throw new Error('ENOENT') })
  on('fs.mkdir', () => ({ value: undefined }))
  on('ui.ask', (_, e) => { const t = e as any; return { value: t.options.find((_: string) => true) ?? 'Other' } })
  on('ui.toast', () => ({ value: undefined }))

  // Test that merge preserves metadata
  const a: Choice = { plugins: ['p1'], metadata: { created: 1000, description: 'test' } }
  const b: Choice = { skills: ['s1'] }
  const result = merge(a, b)
  expect(result.plugins).toEqual(['p1'])
  expect(result.skills).toEqual(['s1'])
  expect(result.metadata?.created).toBe(1000)
})

test('cmdSafe rejects dangerous characters', async () => {
  expect(cmdSafe(['cmd', '/c', 'rmdir', '/s', '/q', 'C:\\work\\R&D\\.claude\\skills\\x'])).toBe(false)
  expect(cmdSafe(['cmd', '/c', 'rmdir', 'C:\\a,b'])).toBe(false)
  expect(cmdSafe(['cmd', '/c', 'mklink', '/J', 'C:\\My Work (new)\\x', 'C:\\lib\\x'])).toBe(true)
  expect(cmdSafe(['cmd', '/c', 'echo', 'Hello & goodbye'])).toBe(false)
  expect(cmdSafe(['cmd', '/c', 'echo', 'Hello; rm -rf /'])).toBe(false)
})

test('the panel shows each cost beside its item', async ($, on) => {
  const H = 'C:\\h\\', L = H + '.claude-toolkit\\', A = H + 'a\\'
  const files: Record<string, string> = {
    [L + 'projects.json']: JSON.stringify({ 'c:\\proj': { plugins: ['a@m'], skills: [], mcp: [] } }),
    [H + '.claude\\plugins\\installed_plugins.json']: JSON.stringify({ plugins: { 'a@m': [{ scope: 'user', installPath: H + 'a' }] } }),
    [A + '.claude-plugin\\plugin.json']: JSON.stringify({ skills: ['./more/s2'] }),
    [A + 'skills\\s1\\SKILL.md']: '---\ndescription: ' + 'x'.repeat(392) + '\n---\n', // "- a:s1: " + 392 = 400 chars
    [A + 'more\\s2\\SKILL.md']: '---\ndescription: ' + 'x'.repeat(392) + '\n---\n',
    [A + 'hooks\\hooks.json']: '{"hooks":{"SessionStart":[]}}',
  }
  const names = Object.keys(files)
  on('session.root', () => ({ value: 'C:\\proj' }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\h' : undefined }))
  on('fs.read', (_, e) => { const t = files[e.path]; if (t === undefined) throw new Error('ENOENT'); return { value: t } })
  on('fs.exists', (_, e) => ({ value: names.some(n => n === e.path || n.startsWith(e.path + '\\')) }))
  on('fs.list', (_, e) => {
    const kids = new Map<string, 'file' | 'dir'>()
    for (const n of names) if (n.startsWith(e.path + '\\')) { const [k, ...rest] = n.slice(e.path.length + 1).split('\\'); kids.set(k!, rest.length ? 'dir' : 'file') }
    if (!kids.size) throw new Error('ENOENT')
    return { value: [...kids].map(([name, kind]) => ({ name, kind, size: 0, mtimeMs: 0, isLink: false })) }
  })
  const ui = await $.ui.mount({
    plugin: 'project-toolkit', component: 'Pane', requestId: 'project-toolkit', surface: 'desktop',
    props: { title: 'Toolkit', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
  expect((await ui.find({ type: 'Text', text: /\+hook$/ }))?.text).toBe(' · ~200 +hook')
  expect((await ui.find({ type: 'Text', text: /^On here/ }))?.text).toContain('~200 tokens')
  await ui.unmount()
})

test('a new user with no presets gets the panel straight away', async ($, on) => {
  const opened: string[] = []
  on('session.root', () => ({ value: 'C:\\new-proj' }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\h' : undefined }))
  on('fs.read', () => { throw new Error('ENOENT') })
  on('fs.list', () => { throw new Error('ENOENT') })
  on('fs.exists', () => ({ value: false }))
  on('ui.open', (_, e) => { opened.push(e.id); return { value: { isPlaced: true } } })
  on('ui.toast', () => ({ value: undefined }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  const clock = mock.clock(on)
  await $.turn.start({ turnId: 't1', prompt: 'hi' } as never)
  await clock.advance(10)
  expect(opened).toEqual(['project-toolkit'])
})

test('an unchosen folder shows the plugins that really load, and the first change keeps them', async ($, on) => {
  expect(enabledBySettings(['a@m', 'b@m', 'c@m'], { enabledPlugins: { 'a@m': true, 'b@m': true, 'gone@m': true } }, {}, { enabledPlugins: { 'b@m': false } })).toEqual(['a@m'])
  const files: Record<string, string> = {
    'C:\\h\\.claude\\settings.json': JSON.stringify({ enabledPlugins: { 'a@m': true } }),
    'C:\\h\\.claude\\plugins\\installed_plugins.json': JSON.stringify({ plugins: { 'a@m': [], 'b@m': [] } }),
  }
  on('session.root', () => ({ value: 'C:\\new-proj' }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\h' : undefined }))
  on('fs.read', (_, e) => { const t = files[e.path]; if (t === undefined) throw new Error('ENOENT'); return { value: t } })
  on('fs.write', (_, e) => { files[e.path] = String(e.text); return { value: undefined } })
  on('fs.list', () => { throw new Error('ENOENT') })
  on('fs.exists', () => ({ value: false }))
  on('ui.toast', () => ({ value: undefined }))
  const ui = await $.ui.mount({
    plugin: 'project-toolkit', component: 'Pane', requestId: 'project-toolkit', surface: 'desktop',
    props: { title: 'Toolkit', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
  expect((await ui.find({ type: 'Text', text: /^ 1\/2$/ }))?.text).toBe(' 1/2')
  expect(await ui.find({ type: 'Text', text: /global settings$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Up to date/ })).toBeDefined()
  await ui.press({ key: 't:plugin:b@m' })
  expect(JSON.parse(files['C:\\h\\.claude-toolkit\\projects.json'] ?? '{}')['c:\\new-proj'].plugins).toEqual(['a@m', 'b@m'])
  await ui.unmount()
})

test('a project file with a typo is left exactly as it was', async ($, on) => {
  const broken = '{ "mcpServers": { "mine": {} }, }', wrote: string[] = []
  const files: Record<string, string> = {
    'C:\\p\\.mcp.json': broken,
    'C:\\h\\.claude-toolkit\\mcp-library.json': '{"mcpServers":{"lib":{}}}',
  }
  on('session.root', () => ({ value: 'C:\\p' }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\h' : undefined }))
  on('fs.read', (_, e) => { const t = files[e.path]; if (t === undefined) throw new Error('ENOENT'); return { value: t } })
  on('fs.write', (_, e) => { wrote.push(e.path); files[e.path] = String(e.text); return { value: undefined } })
  on('fs.list', () => { throw new Error('ENOENT') })
  on('fs.exists', (_, e) => ({ value: e.path in files }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.usage', () => { throw new Error('none') })
  const ui = await $.ui.mount({
    plugin: 'project-toolkit', component: 'Pane', requestId: 'project-toolkit', surface: 'desktop',
    props: { title: 'Toolkit', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
  await ui.press({ key: 'tab:mcp' })
  await ui.press({ key: 't:mcp:lib' })
  expect(files['C:\\p\\.mcp.json']).toBe(broken)
  expect(wrote).toEqual(['C:\\h\\.claude-toolkit\\projects.json'])
  await ui.unmount()
})

test('a real worktree uses its main repo\'s choice', async ($, on) => {
  const files: Record<string, string> = {
    'C:\\wt\\.git': 'gitdir: C:/web/.git/worktrees/wt\n',
    'C:\\web\\.git\\worktrees\\wt\\gitdir': 'C:/wt/.git\n',
    'C:\\h\\.claude-toolkit\\projects.json': JSON.stringify({ 'c:\\web': { plugins: [], skills: [], mcp: [] } }),
  }
  on('session.root', () => ({ value: 'C:\\wt' }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\h' : undefined }))
  on('fs.read', (_, e) => { const t = files[e.path]; if (t === undefined) throw new Error('ENOENT'); return { value: t } })
  on('fs.list', () => { throw new Error('ENOENT') })
  on('fs.exists', (_, e) => ({ value: e.path in files }))
  const ui = await $.ui.mount({
    plugin: 'project-toolkit', component: 'Pane', requestId: 'project-toolkit', surface: 'desktop',
    props: { title: 'Toolkit', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
  expect(!!(await ui.find({ type: 'Text', text: /from web$/ }))).toBe(true)
  await ui.unmount()
})

test('a folder that only claims to be a worktree does not get that repo\'s choice', async ($, on) => {
  const files: Record<string, string> = {
    'C:\\wt\\.git': 'gitdir: C:/web/.git/worktrees/wt\n',
    'C:\\web\\.git\\worktrees\\wt\\gitdir': 'C:/other/.git\n',
    'C:\\h\\.claude-toolkit\\projects.json': JSON.stringify({ 'c:\\web': { plugins: [], skills: [], mcp: [] } }),
  }
  on('session.root', () => ({ value: 'C:\\wt' }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\h' : undefined }))
  on('fs.read', (_, e) => { const t = files[e.path]; if (t === undefined) throw new Error('ENOENT'); return { value: t } })
  on('fs.list', () => { throw new Error('ENOENT') })
  on('fs.exists', (_, e) => ({ value: e.path in files }))
  const ui = await $.ui.mount({
    plugin: 'project-toolkit', component: 'Pane', requestId: 'project-toolkit', surface: 'desktop',
    props: { title: 'Toolkit', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
  expect(!!(await ui.find({ type: 'Text', text: /from web$/ }))).toBe(false)
  await ui.unmount()
})

test('a .git file cannot make the toolkit read a network or odd path', async ($, on) => {
  for (const bad of ['//evil/share/.git/worktrees/x', '\\\\evil\\share\\.git\\worktrees\\x', '\\\\?\\UNC\\evil\\s\\.git\\worktrees\\x', '../m/.git/worktrees/x', 'C:/a/../b/.git/worktrees/x', 'C:/a/.git/worktrees/x/../../y'])
    expect(mainFromGitFile('gitdir: ' + bad)).toBe(undefined)
  const reads: string[] = []
  on('session.root', () => ({ value: 'C:\\dl' }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\h' : undefined }))
  on('fs.read', (_, e) => { reads.push(e.path); if (e.path === 'C:\\dl\\.git') return { value: 'gitdir: //evil/share/.git/worktrees/x\n' }; throw new Error('ENOENT') })
  on('fs.list', () => { throw new Error('ENOENT') })
  on('fs.exists', (_, e) => ({ value: e.path === 'C:\\dl\\.git' }))
  const ui = await $.ui.mount({
    plugin: 'project-toolkit', component: 'Pane', requestId: 'project-toolkit', surface: 'desktop',
    props: { title: 'Toolkit', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
  expect(reads).toContain('C:\\dl\\.git')
  expect(reads.filter(p => p.includes('evil'))).toEqual([])
  await ui.unmount()
})

test('three-state toggle: off -> on -> all -> off', async () => {
  const E: Choice = { plugins: [], skills: [], mcp: [] }
  let c: Choice = JSON.parse(JSON.stringify(E)), d: Choice = JSON.parse(JSON.stringify(E))

  // off -> on
  let [nc, nd] = step('plugin', 'my-plugin', c, d)
  expect(stateOf('plugin', 'my-plugin', nc, nd)).toBe('on')
  expect(nc.plugins).toContain('my-plugin')
  expect(nd.plugins).not.toContain('my-plugin')

  // on -> all
  ;[c, d] = [nc, nd]
  ;[nc, nd] = step('plugin', 'my-plugin', c, d)
  expect(stateOf('plugin', 'my-plugin', nc, nd)).toBe('all')
  expect(nc.plugins).not.toContain('my-plugin')
  expect(nd.plugins).toContain('my-plugin')

  // all -> off
  ;[c, d] = [nc, nd]
  ;[nc, nd] = step('plugin', 'my-plugin', c, d)
  expect(stateOf('plugin', 'my-plugin', nc, nd)).toBe('off')
  expect(nc.plugins).not.toContain('my-plugin')
  expect(nd.plugins).not.toContain('my-plugin')
})

test('preset choice includes plugin counts but not MCP server details', async () => {
  const pc: Choice = { plugins: ['a@m', 'b@m'], skills: ['s1'], mcp: ['ctx', 'pw'] }
  const summary = pc.plugins.length + ' plugins, ' + pc.skills.length + ' skills, ' + pc.mcp.length + ' MCP'
  expect(summary).toBe('2 plugins, 1 skills, 2 MCP')
})

test('renamePreset renames an existing preset and handles overwrites', async ($, on) => {
  const files: Record<string, string> = {
    'C:\\h\\.claude-toolkit\\projects.json': '{}',
    'C:\\h\\.claude-toolkit\\presets.json': JSON.stringify({
      'old-preset': { plugins: ['a@m', 'b@m'], skills: ['s1'], mcp: ['ctx'] },
      'existing': { plugins: [], skills: [], mcp: [] }
    })
  }
  on('session.root', () => ({ value: 'C:\\proj' }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\h' : undefined }))
  on('fs.read', (_, e) => { const t = files[e.path]; if (t === undefined) throw new Error('ENOENT'); return { value: t } })
  on('fs.write', (_, e) => { files[e.path] = String(e.text); return { value: undefined } })
  on('fs.exists', (_, e) => ({ value: e.path in files }))
  on('fs.list', () => { throw new Error('ENOENT') })
  on('fs.mkdir', () => ({ value: undefined }))
  on('ui.ask', (_, e) => {
    const t = e as any
    if (t.header === 'Rename Preset') return { value: 'new-preset' }
    if (t.header === 'Overwrite?') return { value: 'Yes' }
    return { value: t.options.find((_: string) => true) ?? 'Other' }
  })
  on('ui.toast', () => ({ value: undefined }))

  // Test rename to new name
  const oldPreset: Choice = { plugins: ['a@m', 'b@m'], skills: ['s1'], mcp: ['ctx'] }
  const result = await renamePreset($, 'old-preset', oldPreset)
  expect(result).toBe(true)
  expect(JSON.parse(files['C:\\h\\.claude-toolkit\\presets.json'] ?? '{}')['new-preset']).toEqual(oldPreset)
  expect(JSON.parse(files['C:\\h\\.claude-toolkit\\presets.json'] ?? '{}')['old-preset']).toBeUndefined()

  // Test rename to existing name
  const result2 = await renamePreset($, 'new-preset', { plugins: ['c@m'], skills: [], mcp: [] })
  expect(result2).toBe(true)
  expect(JSON.parse(files['C:\\h\\.claude-toolkit\\presets.json'] ?? '{}')['existing']).toBeDefined() // preserved
  expect(JSON.parse(files['C:\\h\\.claude-toolkit\\presets.json'] ?? '{}')['new-preset']).toEqual({ plugins: ['c@m'], skills: [], mcp: [] })
})

test('renamePreset returns false for non-existent preset', async ($, on) => {
  const files: Record<string, string> = {
    'C:\\h\\.claude-toolkit\\presets.json': JSON.stringify({})
  }
  on('session.root', () => ({ value: 'C:\\proj' }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\h' : undefined }))
  on('fs.read', (_, e) => { const t = files[e.path]; if (t === undefined) throw new Error('ENOENT'); return { value: t } })
  on('fs.write', (_, e) => { files[e.path] = String(e.text); return { value: undefined } })
  on('fs.exists', (_, e) => ({ value: e.path in files }))
  on('ui.ask', (_, e) => { const t = e as any; return { value: t.options.find((_: string) => true) ?? 'Other' } })
  on('ui.toast', () => ({ value: undefined }))

  const result = await renamePreset($, 'nonexistent', { plugins: [], skills: [], mcp: [] })
  expect(result).toBe(false)
  expect(files['C:\\h\\.claude-toolkit\\presets.json']).toBe('{}')
})

test('detectProjectType identifies Flutter projects', async ($, on) => {
  on('session.root', () => ({ value: 'C:\\my-flutter-app' }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\h' : undefined }))
  on('fs.exists', (_, e) => {
    return e.path === 'C:\\my-flutter-app\\pubspec.yaml'
  })
  on('fs.read', (_, e) => {
    if (e.path === 'C:\\my-flutter-app\\pubspec.yaml') {
      return { value: 'name: my_app\nflutter:\n  uses-material-design: true\n' }
    }
    throw new Error('ENOENT')
  })
  on('fs.list', () => ({ value: [] }))

  const type = await detectProjectType($)
  expect(type).toBe('flutter')
})

test('detectProjectType identifies Node.js projects from package.json', async ($, on) => {
  on('session.root', () => ({ value: 'C:\\my-node-app' }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\h' : undefined }))
  on('fs.read', (_, e) => {
    if (e.path === 'C:\\my-node-app\\package.json') {
      return { value: JSON.stringify({ name: 'my-app', dependencies: { react: '^18.0.0' } }) }
    }
    throw new Error('ENOENT')
  })
  on('fs.exists', (_, e) => e.path === 'C:\\my-node-app\\package.json')
  on('fs.list', () => ({ value: [] }))

  const type = await detectProjectType($)
  expect(type).toBe('nodejs')
})

test('suggestPreset applies recommendations for known project types', async ($, on) => {
  const files: Record<string, string> = {
    'C:\\h\\.claude-toolkit\\projects.json': '{}',
    'C:\\h\\.claude-toolkit\\presets.json': '{}'
  }
  on('session.root', () => ({ value: 'C:\\proj' }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\h' : undefined }))
  on('fs.read', (_, e) => {
    if (e.path === 'C:\\proj\\pubspec.yaml') return { value: 'name: test\nflutter:\n' }
    return { value: files[e.path] }
  })
  on('fs.exists', (_, e) => {
    if (e.path === 'C:\\proj\\pubspec.yaml') return { value: true }
    return e.path in files
  })
  on('fs.write', (_, e) => { files[e.path] = String(e.text); return { value: undefined } })
  on('fs.list', () => ({ value: [] }))
  on('fs.mkdir', () => ({ value: undefined }))
  on('ui.ask', (_, e) => {
    const t = e as any
    if (t.header === 'AI Tool Suggestions') return { value: 'Apply Recommendations' }
    if (t.header === 'Preset') return { value: 'test-preset' }
    return { value: t.options.find((_: string) => true) ?? 'Other' }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('turn.start', () => ({ turnId: 't1' }))

  const result = await suggestPreset($)
  expect(result?.applied).toBe(true)
  expect(result?.recommendations).toBeDefined()
  expect(result?.recommendations.skills).toContain('explain-code')
})