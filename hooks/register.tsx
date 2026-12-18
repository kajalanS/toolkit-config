import { atom, read, update } from 'claude-code'
import type { Register, EngineInterface } from 'claude-code'

const PANE = 'tool-config-v2'
const ME = 'tool-config@'

// Core state atoms
const tick = atom({ plugin: 'tool-config', key: 'tick' } as const, 0)
const filter = atom({ plugin: 'tool-config', key: 'filter' } as const, 'all')
const tab = atom({ plugin: 'tool-config', key: 'tab' } as const, 'plugin')
const applied = atom({ plugin: 'tool-config', key: 'applied' } as const, '')

type $T = EngineInterface
type J = Record<string, any>
type Kind = 'plugin' | 'skill' | 'mcp'

export type Choice = {
  plugins: string[]
  skills: string[]
  mcp: string[]
  presets?: string[]
  metadata?: {
    created: number
    lastModified: number
    description?: string
  }
}

const EMPTY: Choice = { plugins: [], skills: [], mcp: [] }

// Windows path utilities
const BS = String.fromCharCode(92)
const join = (...p: string[]) => p.join(BS)
const norm = (p: string) => p.split('/').join(BS).replace(/[\\]+$/, '').toLowerCase()

// File utilities
const readJson = async ($: $T, p: string): Promise<J> => {
  try { return JSON.parse(await $.fs.read(p)) } catch { return {} }
}

const readToEdit = async ($: $T, p: string): Promise<J> => {
  if (!(await $.fs.exists(p))) return {}
  const raw = await $.fs.read(p)
  if (!raw.trim()) return {}
  try { return JSON.parse(raw.replace(/^\ufeff/, '')) } catch { throw new Error(p + ' is not valid JSON. Fix it first; nothing was changed.') }
}

const writeJson = ($: $T, p: string, j: J) => $.fs.write(p, JSON.stringify(j, null, 2) + '\n')

const dirs = async ($: $T, p: string): Promise<string[]> => {
  try { return (await $.fs.list(p)).filter(d => d.kind === 'dir' || d.isLink).map(d => d.name).filter(n => !n.startsWith('.')).sort() } catch { return [] }
}

const cmdSafe = (argv: string[]) => !argv.some(a => /[&|<>^%",;=\r\n]/.test(a))

const run = async ($: $T, argv: string[]) => {
  if (!cmdSafe(argv)) {
    $.ui.toast('Tool Config not linked: a folder name contains special characters Windows commands may misinterpret.')
    return false
  }
  try {
    await $.process.run(argv)
    return true
  } catch (e) {
    $.ui.toast('Failed to execute: ' + String(e))
    return false
  }
}

// Core helpers
export const asChoice = (c: any): Choice | undefined =>
  c && Array.isArray(c.plugins) ? { plugins: c.plugins, skills: c.skills ?? [], mcp: c.mcp ?? [] } : undefined

export const stateOf = (kind: Kind, name: string, c: Choice, d: Choice): 'off' | 'on' | 'all' =>
  d[(kind + 's') as keyof typeof d].includes(name) ? 'all' : c[(kind + 's') as keyof typeof c].includes(name) ? 'on' : 'off'

export const step = (kind: Kind, name: string, c: Choice, d: Choice): [Choice, Choice] => {
  const f = kind + 's' as keyof Choice
  const without = (x: Choice): Choice => ({ ...x, [f]: x[f].filter(n => n !== name) })
  const st = stateOf(kind, name, c, d)
  if (st === 'off') return [{ ...c, [f]: [...c[f], name] }, d]
  if (st === 'on') return [without(c), { ...d, [f]: [...d[f], name] }]
  return [without(c), without(d)]
}

export const merge = (a: Choice, b: Choice): Choice => ({
  plugins: [...new Set([...a.plugins, ...b.plugins])],
  skills: [...new Set([...a.skills, ...b.skills])],
  mcp: [...new Set([...a.mcp, ...b.mcp])],
  presets: [...new Set([...(a.presets ?? []), ...(b.presets ?? [])])],
  metadata: { ...b.metadata, created: a.metadata?.created ?? b.metadata?.created ?? Date.now() }
})

export const sameChoice = (a: Choice, b: Choice) => {
  const s = (c: Choice) => JSON.stringify([[...c.plugins].sort(), [...c.skills].sort(), [...c.mcp].sort()])
  return s(a) === s(b)
}

export const toolServer = (tool: string) => tool.startsWith('mcp__') ? tool.slice(5).split('__')[0] : undefined

const sanitize = (n: string) => n.replace(/[^a-zA-Z0-9_-]/g, '_')

// Three-state toggle: off (○), on here (◉), all projects (◆)
type State = 'off' | 'on' | 'all'
type Row = { kind: Kind; name: string; on: boolean; state: State; tag?: string }

const field = { plugin: 'plugins', skill: 'skills', mcp: 'mcp' } as const

const localSettings = (existing: J, inv: { installed: string[]; shadowed: string[]; globalSkills: string[]; libMcp: J }, c: Choice): J => {
  const out: J = { ...existing }
  const plugins: J = { ...(existing.enabledPlugins ?? {}) }
  for (const k of inv.installed) plugins[k] = c.plugins.includes(k)
  for (const k of inv.shadowed) plugins[k] = false
  if (Object.keys(plugins).length) out.enabledPlugins = plugins else delete out.enabledPlugins
  const skills: J = { ...(existing.skillOverrides ?? {}) }
  for (const k of inv.globalSkills) {
    if (!c.skills.includes(k)) skills[k] = 'off'
    else if (skills[k] === 'off') delete skills[k]
  }
  if (Object.keys(skills).length) out.skillOverrides = skills else delete out.skillOverrides
  const lib = Object.keys(inv.libMcp)
  const mcp = [...((existing.enabledMcpjsonServers ?? []) as string[]).filter(k => !lib.includes(k)), ...c.mcp.filter(k => lib.includes(k))]
  if (mcp.length) out.enabledMcpjsonServers = mcp else delete out.enabledMcpjsonServers
  return out
}

const shadowedBy = (plugin: string, mcpNames: string[]) => mcpNames.includes(plugin.split('@')[0] ?? '')

const enabledBySettings = (installed: string[], ...files: J[]): string[] => {
  const on: J = Object.assign({}, ...files.map(f => f.enabledPlugins ?? {}))
  return installed.filter(k => on[k] === true)
}

const governedServer = (srv: string, names: string[]) =>
  names.find(k => srv === sanitize(k) || (srv.startsWith('plugin_') && srv.endsWith('_' + sanitize(k))))

// Token cost estimation
const listingCost = (text: string, name: string): number => {
  const fm = /^﻿?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1]
  if (fm === undefined) return 0
  if (/^disable-model-invocation:\s*['"]?true/m.test(fm)) return 0
  const value = (key: string) => {
    const m = new RegExp('^' + key + ':[ \\t]*(.*(?:\r?\n(?:[ \\t]+.*|(?=\\r?\n)))*)', 'm').exec(fm)
    return (m?.[1] ?? '').replace(/^[>|][+-]?\s/, '').replace(/\s+/g, ' ').trim()
  }
  return Math.ceil(('- ' + name + ': ' + value('description') + ' ' + value('when_to_use')).trimEnd().length / 4)
}

const short = (n: number) => n < 1000 ? String(n) : (n / 1000).toFixed(1) + 'k'

type Cost = { tokens: number; hook?: boolean; onDemand?: boolean }
const costLabel = (c: Cost | undefined) =>
  !c ? '' : ' · ~' + short(c.tokens) + (c.onDemand ? ' when used' : '') + (c.hook ? ' +hook' : '')

const mcpCosts = (tools: readonly { serverName: string; tokens: number; isLoaded: boolean }[]): Record<string, Cost> => {
  const out: Record<string, Cost> = {}
  for (const t of tools) {
    const k = t.serverName.split(':').pop() ?? t.serverName
    const was = out[k]
    out[k] = { tokens: (was?.tokens ?? 0) + t.tokens, onDemand: (was?.onDemand ?? true) && !t.isLoaded }
  }
  return out
}

// Spare detection
const isSpare = (cfg: string, root: string) => norm(root).startsWith(norm(cfg) + BS + 'spares' + BS)

// Path management
let P: { cfg: string; root: string; lib: string; projSkills: string; projMcp: string; projLocal: string } | undefined

const paths = async ($: $T) => {
  const root = await $.session.root()
  if (P && P.root === root) return P
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? ''
  const cfg = (await $.env.get('CLAUDE_CONFIG_DIR')) ?? join(home, '.claude')
  candidatesP = undefined
  return (P = {
    cfg,
    root,
    lib: join(home, '.claude-toolkit'),
    projSkills: join(root, '.claude', 'skills'),
    projMcp: join(root, '.mcp.json'),
    projLocal: join(root, '.claude', 'settings.local.json')
  })
}

const inSpare = async ($: $T) => { const p = await paths($); return isSpare(p.cfg, p.root) }

let choices: J | undefined

const allChoices = async ($: $T) => (choices ??= await readJson($, join((await paths($)).lib, 'projects.json')))

// Worktree detection
const mainFromGitFile = (text: string): string | undefined => {
  const m = /gitdir:\s*(.+)/.exec(text)
  if (!m?.[1]) return
  const g = m[1].trim().split('/').join(BS)
  if (!/^[a-z]:\\[^:]*$/i.test(g) || g.split(BS).includes('..')) return
  const i = g.toLowerCase().lastIndexOf(BS + '.git' + BS + 'worktrees' + BS)
  return i > 0 ? g.slice(0, i) : undefined
}

let candidatesP: Promise<string[]> | undefined

const candidates = async ($: $T) => {
  await paths($); return candidatesP ??= (async () => {
    const { root } = await paths($)
    const out = [root]
    let d = root
    for (let i = 0; i < 30 && d; i++) {
      const g = join(d, '.git')
      if (await $.fs.exists(g)) {
        out.push(d)
        try {
          const file = await $.fs.read(g)
          const main = mainFromGitFile(file)
          const back = main && await $.fs.read(join((/gitdir:\s*(.+)/.exec(file)?.[1] ?? '').trim().split('/').join(BS), 'gitdir'))
          if (main && back && norm(back.trim()) === norm(g)) out.push(main)
        } catch { }
        break
      }
      const up = d.slice(0, d.lastIndexOf(BS))
      if (!up || up === d || !up.includes(BS)) break
      d = up
    }
    return [...new Set(out.map(norm))]
  })()
}

const resolve = async ($: $T): Promise<[Choice, string] | undefined> => {
  const all = await allChoices($)
  for (const k of await candidates($)) {
    const c = asChoice(all[k])
    if (c) return [c, k]
  }
}

const defaultsPath = async ($: $T) => join((await paths($)).lib, 'defaults.json')
const defaults = async ($: $T) => asChoice(await readJson($, await defaultsPath($))) ?? EMPTY
const own = async ($: $T) => (await resolve($))?.[0] ?? EMPTY
const current = async ($: $T) => merge(await own($), await defaults($))

const isSpare2 = (cfg: string, root: string) => norm(root).startsWith(norm(cfg) + BS + 'spares' + BS)

// Save choice to projects.json
const save = async ($: $T, c: Choice, hard?: string) => {
  const p = await paths($)
  if (isSpare(p.cfg, p.root)) {
    $.ui.toast('This chat is not in a project folder yet, so nothing was saved.')
    return false
  }
  const all = (choices = await readToEdit($, join(p.lib, 'projects.json')))
  all[norm(p.root)] = c
  await writeJson($, join(p.lib, 'projects.json'), all)
  await syncProject($, merge(c, await defaults($)), hard)
  return true
}

// Inventory management
interface Inventory {
  globalMcp: J
  libMcp: J
  libSkills: string[]
  globalSkills: string[]
  installed: string[]
  shadowed: string[]
}

let known: Inventory | undefined

const inventory = async ($: $T, fresh = false): Promise<Inventory> => {
  if (known && !fresh) return known
  const p = await paths($)
  const globalMcp: J = (await readJson($, join(p.cfg, '.claude.json'))).mcpServers ?? {}
  const libMcp: J = (await readJson($, join(p.lib, 'mcp-library.json'))).mcpServers ?? {}
  const mcpNames = [...Object.keys(globalMcp), ...Object.keys(libMcp)]
  const all = Object.keys((await readJson($, join(p.cfg, 'plugins', 'installed_plugins.json'))).plugins ?? {}).filter(k => !k.startsWith(ME)).sort()
  return (known = {
    installed: all.filter(k => !shadowedBy(k, mcpNames)),
    shadowed: all.filter(k => shadowedBy(k, mcpNames)),
    globalMcp,
    libMcp,
    libSkills: await dirs($, join(p.lib, 'skills-library')),
    globalSkills: (await dirs($, join(p.cfg, 'skills'))).filter(n => n !== 'synced')
  })
}

// Token costs
const text = async ($: $T, p: string) => { try { return await $.fs.read(p) } catch { return undefined } }
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0)

const pluginCost = async ($: $T, dir: string, name: string): Promise<Cost> => {
  const man = await readJson($, join(dir, '.claude-plugin', 'plugin.json'))
  const at = (rel: string) => join(dir, ...rel.split('/').filter(x => x && x !== '.'))
  const skillDirs = new Set((await dirs($, join(dir, 'skills'))).map(n => join(dir, 'skills', n)))
  for (const rel of [man.skills ?? []].flat() as string[]) {
    const d = at(rel)
    if (await $.fs.exists(join(d, 'SKILL.md'))) skillDirs.add(d)
    else for (const n of await dirs($, d)) skillDirs.add(join(d, n))
  }
  const md = async (sub: string) => {
    try { return (await $.fs.list(join(dir, sub))).filter(f => f.name.endsWith('.md')).map(f => join(dir, sub, f.name)) } catch { return [] }
  }
  const files = [...[...skillDirs].map(d => [join(d, 'SKILL.md'), d.split(BS).pop() ?? '']), ...[...await md('commands'), ...await md('agents')].map(f => [f, (f.split(BS).pop() ?? '').slice(0, -3)]) as [string, string][]
  const tokens = sum(await Promise.all(files.map(async ([f, n]) => listingCost(await text($, f) ?? '', name + ':' + n))))
  const hooks = typeof man.hooks === 'string' ? await text($, at(man.hooks)) : man.hooks ? JSON.stringify(man.hooks) : await text($, join(dir, 'hooks', 'hooks.json'))
  return { tokens, hook: !!hooks?.includes('"SessionStart"') }
}

let costsP: Promise<Record<string, Cost>> | undefined

const fileCosts = ($: $T) => (costsP ??= (async () => {
  const p = await paths($)
  const inv = await inventory($)
  const entries: J = (await readJson($, join(p.cfg, 'plugins', 'installed_plugins.json'))).plugins ?? {}
  const out: Record<string, Cost> = {}

  await Promise.all([
    ...inv.installed.map(async k => {
      const es: J[] = [entries[k] ?? []].flat()
      const e = es.find(x => x.projectPath && norm(x.projectPath) === norm(p.root)) ?? es.find(x => x.scope === 'user') ?? es[0]
      if (e?.installPath && (await $.fs.exists(e.installPath))) {
        out['plugin:' + k] = await pluginCost($, e.installPath, k.split('@')[0] ?? k)
      }
    }),
    ...[...new Set([...inv.globalSkills, ...inv.libSkills])].map(async s => {
      const t = await text($, join(inv.globalSkills.includes(s) ? join(p.cfg, 'skills') : join(p.lib, 'skills-library'), s, 'SKILL.md'))
      if (t !== undefined) out['skill:' + s] = { tokens: listingCost(t, s) }
    }),
  ])
  return out
})().catch(() => ({})))

const serverCosts = async ($: $T) => {
  try { return mcpCosts((await $.session.usage({ breakdown: 'summary' })).context.breakdown?.mcpTools ?? []) } catch { return {} }
}

const unchosen = async ($: $T): Promise<Choice> => {
  const p = await paths($)
  const files = await Promise.all([join(p.cfg, 'settings.json'), join(p.root, '.claude', 'settings.json'), p.projLocal].map(f => readJson($, f)))
  return { ...EMPTY, plugins: enabledBySettings((await inventory($)).installed, ...files) }
}

// Sync project files
const syncProject = async ($: $T, c: Choice, hard?: string) => {
  const p = await paths($)
  if (await $.fs.exists(join(p.root, '.claude-plugin', 'plugin.json'))) return
  const inv = await inventory($)
  let m: J, before: J
  try { m = await readToEdit($, p.projMcp); before = await readToEdit($, p.projLocal) }
  catch (err) { $.ui.toast('Tool Config not applied here: ' + String(err)); return }

  for (const s of inv.libSkills) {
    if (inv.globalSkills.includes(s)) continue
    const dest = join(p.projSkills, s)
    const has = await $.fs.exists(dest)
    const shouldLink = c.skills.includes(s)

    if (shouldLink && !has) {
      await run($, ['cmd', '/c', 'mkdir', p.projSkills])
      await run($, ['cmd', '/c', 'mklink', '/J', dest, join(p.lib, 'skills-library', s)])
    } else if (!shouldLink && has) {
      await run($, ['cmd', '/c', 'rmdir', dest])
      if (hard === s && (await $.fs.exists(dest))) {
        const ans = await $.ui.ask('This project has its own copy of the skill "' + s + '". Delete the folder?', { options: ['Keep it', 'Delete it'], header: 'Skill copy' }).catch(() => '')
        if (ans === 'Delete it') await run($, ['cmd', '/c', 'rmdir', '/s', '/q', dest])
      }
    }
  }

  const servers: J = m.mcpServers ?? {}
  let changed = false
  for (const k of Object.keys(inv.libMcp)) {
    if (c.mcp.includes(k) && JSON.stringify(servers[k]) !== JSON.stringify(inv.libMcp[k])) {
      servers[k] = inv.libMcp[k]
      changed = true
    }
    if (!c.mcp.includes(k) && k in servers) {
      delete servers[k]
      changed = true
    }
  }
  if (changed) await writeJson($, p.projMcp, { ...m, mcpServers: servers })

  const after = localSettings(before, inv, c)
  if (JSON.stringify(after) !== JSON.stringify(before)) {
    try { await writeJson($, p.projLocal, after) }
    catch (err) { $.ui.toast('Could not write .claude/settings.local.json (' + String(err) + ')') }
  }
}

// Presets
const presetsFile = async ($: $T) => join((await paths($)).lib, 'presets.json')

const presets = async ($: $T): Promise<Record<string, Choice>> => {
  const raw = await readJson($, await presetsFile($))
  const out: Record<string, Choice> = {}
  for (const [k, v] of Object.entries(raw)) {
    const c = asChoice(v)
    if (c) out[k] = c
  }
  return out
}

const usePreset = async ($: $T, name: string) => {
  const c = (await presets($))[name]
  if (!c) return false
  return save($, { plugins: [...c.plugins], skills: [...c.skills], mcp: [...c.mcp] })
}

const savePreset = async ($: $T, c: Choice, name?: string) => {
  const all = await readToEdit($, await presetsFile($))
  const presetName = name ?? (await $.ui.ask('Save as which preset name?', { options: ['Save'], header: 'Preset' })).trim()
  if (!presetName) return
  all[presetName] = c
  await writeJson($, await presetsFile($), all)
  $.ui.toast('Saved preset "' + presetName + '".')
}

const renamePreset = async ($: $T, oldName: string, c: Choice) => {
  const all = await readToEdit($, await presetsFile($))
  if (!(oldName in all)) {
    $.ui.toast('Preset "' + oldName + '" not found.')
    return false
  }
  const newName = (await $.ui.ask('New name for "' + oldName + '"?', { options: ['Rename', 'Cancel'], header: 'Rename Preset' })).trim()
  if (!newName || newName === 'Cancel') return false
  if (newName in all) {
    const overwrite = await $.ui.ask('Preset "' + newName + '" exists. Overwrite?', { options: ['Yes', 'No'], header: 'Overwrite?' })
    if (overwrite !== 'Yes') return false
  }
  all[newName] = c
  delete all[oldName]
  await writeJson($, await presetsFile($), all)
  $.ui.toast('Preset "' + oldName + '" renamed to "' + newName + '".')
  return true
}

// Project type definitions for AI-powered recommendations
type ProjectType = 'flutter' | 'react-native' | 'android' | 'ios' | 'nodejs' | 'python' | 'rust' | 'go' | 'csharp' | 'unity' | 'nextjs' | 'sveltekit' | 'unknown'

type ProjectRecommendations = {
  skills: string[]
  mcp: string[]
  plugins: string[]
  description: string
}

// Map of project type to recommended tools
const projectRecommendations: Record<ProjectType, ProjectRecommendations> = {
  flutter: {
    skills: ['explain-code', 'search'],
    mcp: [],
    plugins: [],
    description: 'Flutter/Dart mobile/web application'
  },
  'react-native': {
    skills: ['frontend-design', 'functions'],
    mcp: [],
    plugins: [],
    description: 'React Native mobile application'
  },
  android: {
    skills: ['csharp-docs'],
    mcp: [],
    plugins: [],
    description: 'Android native development'
  },
  ios: {
    skills: ['csharp-docs'],
    mcp: [],
    plugins: [],
    description: 'iOS native development'
  },
  nodejs: {
    skills: ['nodejs-best-practices', 'nodejs-backend-patterns', 'frontend-design'],
    mcp: [],
    plugins: [],
    description: 'Node.js backend development'
  },
  python: {
    skills: ['search'],
    mcp: [],
    plugins: [],
    description: 'Python project'
  },
  rust: {
    skills: ['search'],
    mcp: [],
    plugins: [],
    description: 'Rust project'
  },
  go: {
    skills: ['search'],
    mcp: [],
    plugins: [],
    description: 'Go project'
  },
  csharp: {
    skills: ['csharp-docs', 'csharp-async', 'csharp-xunit'],
    mcp: [],
    plugins: [],
    description: 'C#/.NET project'
  },
  unity: {
    skills: ['unity-ui', 'unity-pipeline', 'unity-asset-transformer-toolkit'],
    mcp: [],
    plugins: [],
    description: 'Unity game project'
  },
  nextjs: {
    skills: ['next-best-practices', 'next-cache-components', 'frontend-design'],
    mcp: [],
    plugins: [],
    description: 'Next.js application'
  },
  sveltekit: {
    skills: ['frontend-design'],
    mcp: [],
    plugins: [],
    description: 'SvelteKit application'
  },
  unknown: {
    skills: [],
    mcp: [],
    plugins: [],
    description: 'Generic project - select tools as needed'
  }
}

// Detect project type from project files
const detectProjectType = async ($: $T): Promise<ProjectType> => {
  const p = await paths($)
  const root = p.root

  try {
    // Check for Flutter/Dart
    const pubspec = await $.fs.exists(join(root, 'pubspec.yaml'))
    if (pubspec) {
      const content = await $.fs.read(join(root, 'pubspec.yaml'))
      if (content.includes('flutter:') || content.includes('cupertino:') || content.includes('material:')) {
        return 'flutter'
      }
      return 'dart' as ProjectType // fallback
    }

    // Check for React Native (package.json with react-native)
    const packageJson = await $.fs.read(join(root, 'package.json')).catch(() => null)
    if (packageJson) {
      const pkg = JSON.parse(packageJson)
      const deps = JSON.stringify(pkg.dependencies || pkg.devDependencies || {})
      if (deps.includes('react-native')) return 'react-native'
      if (deps.includes('next')) return 'nextjs'
      if (deps.includes('svelte') || deps.includes('sveltekit')) return 'sveltekit'
      if (deps.includes('react')) return 'nodejs' // plain React
    }

    // Check for Android (build.gradle)
    if (await $.fs.exists(join(root, 'build.gradle')) || await $.fs.exists(join(root, 'settings.gradle'))) {
      return 'android'
    }

    // Check for iOS (Podfile)
    if (await $.fs.exists(join(root, 'Podfile'))) {
      return 'ios'
    }

    // Check for Unity (ProjectSettings, Packages folder)
    if (await $.fs.exists(join(root, 'ProjectSettings')) || await $.fs.exists(join(root, 'Packages'))) {
      try {
        const projectSettings = await $.fs.list(join(root, 'ProjectSettings'))
        if (projectSettings.some(d => d.name === 'ProjectVersion.txt')) return 'unity'
      } catch {}
    }

    // Check for Python (requirements.txt, setup.py, pyproject.toml)
    if (await $.fs.exists(join(root, 'requirements.txt')) ||
        await $.fs.exists(join(root, 'setup.py')) ||
        await $.fs.exists(join(root, 'pyproject.toml'))) {
      return 'python'
    }

    // Check for Rust (Cargo.toml)
    if (await $.fs.exists(join(root, 'Cargo.toml'))) {
      return 'rust'
    }

    // Check for Go (go.mod)
    if (await $.fs.exists(join(root, 'go.mod'))) {
      return 'go'
    }

    // Check for C# (.csproj, .sln)
    if ((await $.fs.list(root)).some(f => f.name.endsWith('.csproj') || f.name.endsWith('.sln'))) {
      return 'csharp'
    }

    // Check for generic Node.js (any package.json)
    if (await $.fs.exists(join(root, 'package.json'))) {
      return 'nodejs'
    }

  } catch {
    // Fall through to unknown
  }

  return 'unknown'
}

// Export for testing
export { detectProjectType, getRecommendedPresets, suggestPreset }

// Get AI-recommended presets for a detected project type
const getRecommendedPresets = async ($: $T): Promise<{ recommendations: ProjectRecommendations; confidence: number }> => {
  const projectType = await detectProjectType($)
  const recs = projectRecommendations[projectType]

  // Confidence based on how specific the detection was
  const confidence = projectType === 'unknown' ? 0.3 : 0.8

  return { recommendations: recs, confidence }
}

// Show AI-powered preset suggestion
const suggestPreset = async ($: $T) => {
  try {
    const { recommendations, confidence } = await getRecommendedPresets($)

    if (confidence < 0.5) {
      $.ui.toast('Unable to detect project type - showing generic options.')
      return null
    }

    const projectType = await detectProjectType($)
    const typeLabel = recommendations.description.split(' - ')[0] || projectType

    const proceed = await $.ui.ask(
      `AI detected a ${typeLabel} project. Apply recommended tools?`,
      {
        options: ['Apply Recommendations', 'Customize', 'Cancel'],
        header: 'AI Tool Suggestions'
      }
    )

    if (proceed === 'Cancel') return null
    if (proceed === 'Customize') return recommendations

    // Apply recommendations
    await savePreset($, recommendations)
    const currentChoice = merge(await own($), recommendations)
    await save($, currentChoice as Choice)

    return { applied: true, recommendations }
  } catch (e) {
    $.ui.toast('Error analyzing project: ' + String(e))
    return null
  }
}

// Workflow types for automated suggestions
type WorkflowType = 'brainstorming' | 'implementation' | 'research' | 'review' | 'debug'

// Workflow-to-skills mapping for automated suggestions
const workflowSkills: Record<WorkflowType, { skills: string[]; description: string }> = {
  brainstorming: {
    skills: ['superpowers:brainstorming', 'superpowers:writing-plans', 'compound-engineering:ce-ideate'],
    description: 'Creative ideation and plan generation'
  },
  implementation: {
    skills: ['feature-dev:feature-dev', 'superpowers:test-driven-development', 'compound-engineering:ce-code-architect'],
    description: 'Feature implementation and code development'
  },
  research: {
    skills: ['compound-engineering:ce-web-researcher', 'compound-engineering:ce-repo-research-analyst', 'compound-engineering:ce-git-history-analyzer'],
    description: 'Codebase exploration and information gathering'
  },
  review: {
    skills: ['compound-engineering:ce-code-review', 'compound-engineering:ce-correctness-reviewer', 'compound-engineering:ce-security-lens-reviewer'],
    description: 'Code review and quality assessment'
  },
  debug: {
    skills: ['superpowers:systematic-debugging', 'compound-engineering:ce-debug', 'compound-engineering:ce-performance-oracle'],
    description: 'Bug investigation and debugging'
  }
}

// Get workflow suggestion based on user prompt analysis
const getWorkflowSuggestion = async ($: $T, message: string): Promise<{ workflow: WorkflowType; confidence: number } | null> => {
  const lowerMsg = message.toLowerCase()

  // Keyword-based detection
  const keywords = {
    brainstorming: ['idea', 'brainstorm', 'think', 'explore', 'idea generation', 'plan', 'strategy', 'architect'],
    implementation: ['build', 'code', 'implement', 'feature', 'create', 'develop', 'write', 'add'],
    research: ['find', 'search', 'look', 'analyze', 'review', 'examine', 'understand'],
    review: ['review', 'audit', 'check', 'assess', 'evaluate', 'quality'],
    debug: ['bug', 'error', 'fix', 'debug', 'issue', 'problem', 'crash']
  }

  for (const [workflow, words] of Object.entries(keywords) as [WorkflowType, string[]][]) {
    const matches = words.filter(w => lowerMsg.includes(w))
    if (matches.length >= 2) {
      return { workflow, confidence: Math.min(0.9, matches.length * 0.25) }
    }
  }

  return null
}

// Show automated workflow skill suggestions
const showWorkflowSuggestions = async ($: $T, message: string) => {
  const suggestion = await getWorkflowSuggestion($, message)
  if (!suggestion) return null

  const { workflow, confidence } = suggestion
  const wfSkills = workflowSkills[workflow]

  const proceed = await $.ui.ask(
    `Based on your message, I suggest the **${wfSkills.description}** workflow with skills:\n\n${wfSkills.skills.join(', ')}\n\nApply these skills to this conversation?`,
    {
      options: ['Apply Workflow', 'Customize Selections', 'Cancel'],
      header: `Workflow Suggestion (${Math.round(confidence * 100)}% confidence)`
    }
  )

  if (proceed === 'Cancel') return null
  if (proceed === 'Customize Selections') {
    const selected = await $.ui.ask('Select skills to add (comma-separated):', {
      options: wfSkills.skills,
      header: 'Customize Skills'
    })
    return { workflow, skills: selected ? selected.split(',').map(s => s.trim()) : [] }
  }

  return { workflow, skills: wfSkills.skills, applied: true }
}

// Apply workflow skills to current session
const applyWorkflowSkills = async ($: $T, skills: string[]) => {
  const current = merge(await own($), { plugins: [], skills, mcp: [] })
  await save($, current as Choice)
  $.ui.toast(`Applied ${skills.length} workflow skills for ${workflowSkills['brainstorming'].description || 'this task'}.`)
}

// Apply to running chat
const lastApplied = async ($: $T): Promise<Choice> => {
  try { return asChoice(JSON.parse(await read($, applied))) ?? EMPTY } catch { return EMPTY }
}

const applyNow = async ($: $T) => {
  const now = await current($)
  const before = await lastApplied($)
  const inv = await inventory($)
  const governed = new Set([...Object.keys(inv.globalMcp), ...Object.keys(inv.libMcp)])

  const connected = await Promise.allSettled(
    now.mcp.filter(x => !before.mcp.includes(x) && governed.has(x)).map(async s => {
      try {
        const result = await $.mcp.connect(s)
        return result.isConnected ? s : null
      } catch { return null }
    })
  )

  const failed: string[] = []
  for (const r of connected) {
    if (r.status === 'fulfilled' && r.value) continue
    failed.push('unknown')
  }

  if (before.mcp.some(x => !now.mcp.includes(x))) $.ui.invalidate('tool.offer')
  const pluginsChanged = !sameChoice({ ...EMPTY, plugins: before.plugins }, { ...EMPTY, plugins: now.plugins })

  await update($, applied, () => JSON.stringify(now))
  await update($, tick, n => n + 1)

  $.ui.toast('Tool Config applied.' +
    (failed.length ? ' Need fresh chats for: ' + [...new Set(failed)].join(',') + '.' : '') +
    (pluginsChanged ? ' Plugin changes load in a new chat.' : '')
  )
}

// Session follow logic
const CUSTOM = 'Customize…'
const asked = new Map<string, number>()

const pick = async ($: $T) => {
  if (await inSpare($) || (await resolve($))) return

  const key = norm((await paths($)).root)
  const n = asked.get(key) ?? 0
  if (n >= 2 || n < 0) return
  asked.set(key, -1)

  const names = Object.keys(await presets($))
  const folder = (await paths($)).root.split(BS).pop()

  if (!names.length) {
    // Try AI-powered suggestion first
    const aiResult = await suggestPreset($)
    if (aiResult?.applied) {
      await applyNow($)
      return
    }

    await update($, tab, () => 'plugin')
    const { isPlaced } = await $.ui.open({ id: PANE, title: 'Tool Config', focus: true, closeOnEscape: true })
    asked.set(key, isPlaced ? 2 : n + 1)
    if (isPlaced) $.ui.toast('No tool config chosen for "' + folder + '" yet. Configure what this project needs.')
    return
  }

  try {
    const ans = await $.ui.ask('No tool config for "' + folder + '". Pick a preset or type another.', { options: [...names.slice(0, 3), CUSTOM], header: 'Tool Config' })
    asked.set(key, 2)

    if (ans !== CUSTOM && (await usePreset($, ans))) {
      await applyNow($)
      return
    }
    if (ans !== CUSTOM) $.ui.toast('No preset "' + ans + '". Pick from the panel.')
  } catch {
    asked.set(key, n + 1)
    return
  }

  await update($, tab, () => 'preset')
  await $.ui.open({ id: PANE, title: 'Tool Config', focus: true, closeOnEscape: true })
}

let seenRoot: string | undefined

const follow = async ($: $T, force = false) => {
  const root = norm(await $.session.root())
  if (root === seenRoot && !force) {
    if (!(await resolve($))) await pick($)
    return
  }

  seenRoot = root
  choices = undefined

  if (await inSpare($)) return

  const found = await resolve($)
  if (found) {
    const eff = await current($)
    await syncProject($, eff)
    if (!sameChoice(await lastApplied($), eff)) await applyNow($)
  } else {
    await pick($)
  }

  await update($, tick, n => n + 1)
}

const followSoon = ($: $T, ms = 0) => {
  $.clock.after(ms, () => {
    follow($).catch(() => $.ui.toast('No tool config chosen for this folder. Run /tool-config.'))
  })
}

const rowsFor = async ($: $T, c: Choice, d: Choice): Promise<Row[]> => {
  const inv = await inventory($)
  const row = (kind: Kind, name: string, tag?: string): Row => {
    const state = stateOf(kind, name, c, d)
    return { kind, name, state, on: state !== 'off', tag }
  }

  const rows: Row[] = []
  for (const k of inv.installed) rows.push(row('plugin', k))
  for (const s of inv.globalSkills) rows.push(row('skill', s))
  for (const s of inv.libSkills) if (!inv.globalSkills.includes(s)) rows.push(row('skill', s, 'library'))
  for (const k of Object.keys(inv.globalMcp)) rows.push(row('mcp', k))
  for (const k of Object.keys(inv.libMcp)) if (!(k in inv.globalMcp)) rows.push(row('mcp', k, 'library'))

  return rows
}

// UI rendering
export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'tool-config', description: 'Pick plugins, skills and MCP servers for this project' })
    const res = await next(e)
    const eff = await current($)
    await update($, applied, () => JSON.stringify(eff))
    seenRoot = undefined
    followSoon($, 1500)
    return res
  })

  on('classic.CwdChanged', async ($, e, next) => { const res = await next(e); followSoon($); return res })

  on('turn.start', async ($, e, next) => { if (e.agentId === undefined) followSoon($); return next(e) })

  // MCP server governance
  on('mcp.connect', async ($, e, next) => {
    const name = e.server.split(':').pop() ?? e.server
    const inv = await inventory($)
    if ((name in inv.globalMcp || name in inv.libMcp) && !(await current($)).mcp.includes(name)) {
      return {
        value: {
          isConnected: false,
          reason: 'disabled',
          message: name + ' is off for this project (/tool-config).'
        }
      }
    }
    return next(e)
  })

  // Tool blocking for disabled MCP servers
  on('tool.offer', async ($, e, next) => {
    const srv = toolServer(e.tool)
    if (!srv) return next(e)
    const inv = await inventory($)
    const gov = governedServer(srv, [...Object.keys(inv.globalMcp), ...Object.keys(inv.libMcp)])
    if (gov && !(await current($)).mcp.includes(gov)) {
      return { isOffered: false, breakPromptCache: true }
    }
    return next(e)
  })

  // Skill prompt override for disabled skills
  on('skill.prompt', async ($, e, next) => {
    const inv = await inventory($)
    if (inv.globalSkills.includes(e.skill) && !(await current($)).skills.includes(e.skill)) {
      return {
        text: 'The skill "' + e.skill + '" is switched off for this project in /tool-config. Tell the user and do not follow it.'
      }
    }
    return next(e)
  })

  on('command.run', { command: 'tool-config' }, async $ => {
    choices = undefined
    P = undefined
    costsP = undefined
    await inventory($, true)
    if (!(await resolve($))) await update($, tab, () => 'preset')
    await $.ui.open({ id: PANE, title: 'Tool Config', focus: true, closeOnEscape: true })
    return { text: 'Tool Config opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    await read($, tick)
    const kind = await read($, tab)
    const show = await read($, filter)
    const p = await paths($)
    const found = await resolve($)
    const c = found?.[0] ?? await unchosen($)
    const d = await defaults($)
    const all = await rowsFor($, c, d)
    const dirty = !sameChoice(await lastApplied($), merge(found?.[0] ?? EMPTY, d))
    const nice = (n: string) => n.split('@')[0]
    const bump = () => update($, tick, n => n + 1)

    const toggle = async (r: Row) => {
      try {
        const [n, nd] = step(r.kind, r.name, c, d)
        if (!sameChoice(nd, d)) await writeJson($, await defaultsPath($), nd)
        const ok = await save($, n, r.state === 'all' && r.tag === 'library' ? r.name : undefined)
        if (ok && r.state === 'on') {
          $.ui.toast(nice(r.name) + (r.state === 'all' ? ' is now on in all projects.' : ' saved for this project.'))
        }
      } catch (err) {
        $.ui.toast('Tool Config could not change ' + nice(r.name) + ': ' + String(err))
      }
      await bump()
    }

    const tabs: [string, string, string][] = [
      ['preset', 'Presets', '0'],
      ['plugin', 'Plugins', '1'],
      ['skill', 'Skills', '2'],
      ['mcp', 'MCP', '3']
    ]

    const where = isSpare(p.cfg, p.root)
      ? ' · this chat has not moved into a project yet'
      : found
        ? (found[1] === norm(p.root) ? '' : ' · from ' + found[1].split(BS).pop())
        : ' · nothing chosen yet: plugins follow your global settings, MCP servers and skills are off'

    const head = (
      <Box flexDirection="column">
        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
          {tabs.map(([k, label, hk], i) => {
            const sec = all.filter(r => r.kind === k)
            return (
              <Button key={'tab:' + k} hotkey={hk} plain dimColor={k !== kind} onPress={() => update($, tab, () => k)}>
                <Text bold={k === kind} underline={k === kind}>{label}</Text>
                {k === 'preset' ? null : <Text dimColor>{' ' + sec.filter(r => r.on).length + '/' + sec.length}</Text>}
              </Button>
            )
          })}
        </Box>
        <Text dimColor>{p.root.split(BS).pop() + where}</Text>
        {dirty
          ? <Button key="apply" autoFocus onPress={() => applyNow($)}><Text color="green" bold>{'▶ Apply to this chat'}</Text></Button>
          : <Text dimColor>Up to date with this chat.</Text>}
      </Box>
    )

    if (kind === 'preset') {
      const ps = await presets($)
      const names = Object.keys(ps)
      const press = async (n: string) => {
        const ok = await usePreset($, n)
        await bump()
        if (ok) $.ui.toast('Preset "' + n + '" chosen. Press Apply.')
      }
      return (
        <Box flexDirection="column">
          {head}
          <Box flexDirection="column" marginTop={1}>
            {names.length ? names.map((n, i) => {
              const pc = ps[n]
              return (
                <Box key={'preset:' + n} flexDirection="row" alignItems="center" marginBottom={0.5}>
                  <Button plain autoFocus={!dirty && i === 0 ? true : undefined} onPress={() => press(n)} style={{ flex: 1 }}>
                    <Text color={sameChoice(pc, c) ? 'green' : undefined}>
                      {(sameChoice(pc, c) ? '◉ ' : '○ ') + n}
                    </Text>
                    <Text dimColor>{' · ' + pc.plugins.length + ' plugins, ' + pc.skills.length + ' skills, ' + pc.mcp.length + ' MCP'}</Text>
                  </Button>
                  <Button plain dimColor onPress={async () => {
                    await renamePreset($, n, pc)
                    await bump()
                  }}><Text dimColor>(rename)</Text></Button>
                </Box>
              )
            }) : <Text dimColor>No presets yet.</Text>}
            <Button key="save" plain onPress={async () => {
              const currentChoice = await resolve($)?.flat() ?? await unchosen($)
              await savePreset($, currentChoice as Choice)
              bump()
            }}><Text>{'+ Save this folder as a preset'}</Text></Button>
            <Button key="ai-suggest" plain onPress={async () => {
              const result = await suggestPreset($)
              if (result?.applied) bump()
            }}><Text dimColor>🤖 AI Suggest</Text></Button>
          </Box>
          <Text dimColor>Pick a preset, fine-tune in the other tabs, then Apply. Press (rename) on a preset to rename it.</Text>
        </Box>
      )
    }

    const section = all.filter(r => r.kind === kind)
    const files: Record<string, Cost> = kind === 'mcp' ? {} : await fileCosts($)
    const servers: Record<string, Cost> = kind === 'mcp' ? await serverCosts($) : {}
    const costOf = (r: Row): Cost | undefined =>
      r.kind === 'mcp' ? servers[sanitize(r.name)] ?? servers[r.name] : files[r.kind + ':' + r.name]

    const total = sum(section.filter(r => r.on).map(r => {
      const x = costOf(r)
      return !x || x.onDemand ? 0 : x.tokens
    }))

    const rows = section.filter(r => show === 'all' || (show === 'on') === r.on).sort((a, b) => a.name.localeCompare(b.name))
    const views: [string, string, string][] = [
      ['all', 'All', 'a'],
      ['on', 'On', 'o'],
      ['off', 'Off', 'f']
    ]

    return (
      <Box flexDirection="column">
        {head}
        <Box flexDirection="row" flexWrap="wrap" columnGap={2} marginTop={1}>
          <Text dimColor>Show</Text>
          {views.map(([v, label, k]) => (
            <Button key={'view:' + v} hotkey={k} plain dimColor={v !== show} onPress={() => update($, filter, () => v)}>
              <Text bold={v === show} underline={v === show}>{label}</Text>
            </Button>
          ))}
        </Box>
        <Box flexDirection="column" marginTop={1}>
          {rows.length ? rows.map((r, i) => (
            <Button key={'t:' + r.kind + ':' + r.name} plain autoFocus={!dirty && i === 0 ? true : undefined} onPress={() => toggle(r)}>
              <Text color={r.state === 'all' ? 'cyan' : r.on ? 'green' : undefined} dimColor={!r.on}>
                {r.state === 'all' ? '◆ ' : r.on ? '◉ ' : '○ '}
              </Text>
              <Text dimColor={!r.on}>{nice(r.name)}</Text>
              <Text dimColor>{costLabel(costOf(r))}</Text>
              {r.tag ? <Text dimColor>{' · ' + r.tag}</Text> : null}
              {!found && r.kind === 'plugin' && r.state === 'on' ? <Text dimColor>{' · global settings'}</Text> : null}
              {r.state === 'all' ? <Text color="cyan">{' · all projects'}</Text> : null}
            </Button>
          )) : <Text dimColor>Nothing here.</Text>}
        </Box>
        <Text dimColor>{'On here: ~' + short(total) + ' tokens in every chat (estimate).' + (kind === 'plugin' ? ' +hook: may add more text at chat start.' : kind === 'mcp' ? ' Only servers connected in this chat show a cost.' : '')}</Text>
        <Text dimColor>Enter: ○ off → ◉ on here → ◆ all projects · Apply makes it live · Esc close</Text>
      </Box>
    )
  })
}