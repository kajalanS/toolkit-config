import { atom, read, update } from 'claude-code'
import type { Register, EngineInterface } from 'claude-code'

// The pane id is the plugin name: the host asks the plugin of that name to draw it
const PANE = 'tool-config'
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
    lastModified?: number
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

export const cmdSafe = (argv: string[]) => !argv.some(a => /[&|<>^%",;=\r\n]/.test(a))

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
export type State = 'off' | 'on' | 'all'

// Choice field that holds each kind of item ('mcp' is not 'mcps')
const field = { plugin: 'plugins', skill: 'skills', mcp: 'mcp' } as const

export const asChoice = (c: any): Choice | undefined =>
  c && Array.isArray(c.plugins)
    ? {
        plugins: c.plugins,
        skills: c.skills ?? [],
        mcp: c.mcp ?? [],
        ...(c.metadata && typeof c.metadata === 'object' ? { metadata: c.metadata } : {})
      }
    : undefined

export const stateOf = (kind: Kind, name: string, c: Choice, d: Choice): State =>
  d[field[kind]].includes(name) ? 'all' : c[field[kind]].includes(name) ? 'on' : 'off'

export const step = (kind: Kind, name: string, c: Choice, d: Choice): [Choice, Choice] => {
  const f = field[kind]
  const without = (x: Choice): Choice => ({ ...x, [f]: x[f].filter(n => n !== name) })
  const st = stateOf(kind, name, c, d)
  if (st === 'off') return [{ ...c, [f]: [...c[f], name] }, d]
  if (st === 'on') return [without(c), { ...d, [f]: [...d[f], name] }]
  return [without(c), without(d)]
}

const union = (x?: string[], y?: string[]) => [...new Set([...(x ?? []), ...(y ?? [])])]

// Accepts partial choices so presets and defaults written by hand still merge
export const merge = (a: Partial<Choice>, b: Partial<Choice>): Choice => {
  const out: Choice = { plugins: union(a.plugins, b.plugins), skills: union(a.skills, b.skills), mcp: union(a.mcp, b.mcp) }
  const presets = union(a.presets, b.presets)
  if (presets.length) out.presets = presets
  if (a.metadata || b.metadata) {
    out.metadata = { ...a.metadata, ...b.metadata, created: a.metadata?.created ?? b.metadata?.created ?? Date.now() } as Choice['metadata']
  }
  return out
}

export const sameChoice = (a: Choice, b: Choice) => {
  const s = (c: Choice) => JSON.stringify([[...c.plugins].sort(), [...c.skills].sort(), [...c.mcp].sort()])
  return s(a) === s(b)
}

export const toolServer = (tool: string) => tool.startsWith('mcp__') ? tool.slice(5).split('__')[0] : undefined

const sanitize = (n: string) => n.replace(/[^a-zA-Z0-9_-]/g, '_')

// Three-state toggle: off (○), on here (◉), all projects (◆)
type Row = { kind: Kind; name: string; on: boolean; state: State; tag?: string }

export const localSettings = (existing: J, inv: { installed: string[]; shadowed: string[]; globalSkills: string[]; libMcp: J }, c: Choice): J => {
  const out: J = { ...existing }
  const plugins: J = { ...(existing.enabledPlugins ?? {}) }
  for (const k of inv.installed) plugins[k] = c.plugins.includes(k)
  for (const k of inv.shadowed) plugins[k] = false
  if (Object.keys(plugins).length) out.enabledPlugins = plugins; else delete out.enabledPlugins
  const skills: J = { ...(existing.skillOverrides ?? {}) }
  for (const k of inv.globalSkills) {
    if (!c.skills.includes(k)) skills[k] = 'off'
    else if (skills[k] === 'off') delete skills[k]
  }
  if (Object.keys(skills).length) out.skillOverrides = skills; else delete out.skillOverrides
  const lib = Object.keys(inv.libMcp)
  const mcp = [...((existing.enabledMcpjsonServers ?? []) as string[]).filter(k => !lib.includes(k)), ...c.mcp.filter(k => lib.includes(k))]
  if (mcp.length) out.enabledMcpjsonServers = mcp; else delete out.enabledMcpjsonServers
  return out
}

export const shadowedBy = (plugin: string, mcpNames: string[]) => mcpNames.includes(plugin.split('@')[0] ?? '')

// ---------------------------------------------------------------------------
// Plugin ids are "name@marketplace". The same plugin can be installed from two
// marketplaces (for example superpowers@claude-plugins-official and
// superpowers@inline); both then load their skills and hooks. These helpers
// find such duplicates and turn bare names ("superpowers") into real ids so
// presets can be shared between machines.
// ---------------------------------------------------------------------------
export const pluginName = (id: string) => id.split('@')[0] ?? id
export const pluginMarket = (id: string) => (id.includes('@') ? id.slice(id.indexOf('@') + 1) : '')

export const DEFAULT_PREFER = ['claude-plugins-official', 'anthropic-plugin-directory']

const marketRank = (m: string, prefer: string[]) => {
  const i = prefer.indexOf(m)
  return i >= 0 ? i : m === 'inline' ? 10000 : 1000
}

// Best copy first: preferred marketplaces, then other named ones, then "inline"
export const bestFirst = (ids: string[], prefer: string[] = DEFAULT_PREFER) =>
  [...ids].sort((a, b) => marketRank(pluginMarket(a), prefer) - marketRank(pluginMarket(b), prefer) || a.localeCompare(b))

export const duplicateGroups = (ids: string[], prefer: string[] = DEFAULT_PREFER): Record<string, string[]> => {
  const by: Record<string, string[]> = {}
  for (const id of ids) (by[pluginName(id)] ??= []).push(id)
  const out: Record<string, string[]> = {}
  for (const [n, g] of Object.entries(by)) if (g.length > 1) out[n] = bestFirst(g, prefer)
  return out
}

// Every copy except the best one
export const duplicateLosers = (ids: string[], prefer: string[] = DEFAULT_PREFER): string[] =>
  Object.values(duplicateGroups(ids, prefer)).flatMap(g => g.slice(1))

const matchesName = (id: string, want: string) => pluginName(id) === want

// "superpowers" -> "superpowers@claude-plugins-official". A bare name also matches
// "name-something" when nothing matches exactly ("claude-security" -> "claude-security-plugin").
export const resolvePluginIds = (installed: string[], wanted: string[], prefer: string[] = DEFAULT_PREFER): string[] => {
  const out: string[] = []
  for (const w of wanted) {
    if (w.includes('@')) { out.push(w); continue }
    const exact = installed.filter(k => matchesName(k, w))
    const pool = exact.length ? exact : installed.filter(k => pluginName(k).startsWith(w + '-'))
    // a prefix that matches several different plugins is ambiguous: pick nothing rather than guess
    if (!exact.length && new Set(pool.map(pluginName)).size > 1) continue
    const hit = bestFirst(pool, prefer)[0]
    if (hit) out.push(hit)
  }
  return [...new Set(out)]
}

// Bare names that match no installed plugin
export const unresolvedPlugins = (installed: string[], wanted: string[]): string[] => {
  const ok = new Set(resolvePluginIds(installed, wanted).map(pluginName))
  return wanted.filter(w => !w.includes('@') && ![...ok].some(n => n === w || n.startsWith(w + '-')))
}

export type ToolkitConfig = { preferMarketplaces: string[]; dedupePlugins: boolean; workflowHints: boolean }
const CONFIG_DEFAULT: ToolkitConfig = { preferMarketplaces: DEFAULT_PREFER, dedupePlugins: true, workflowHints: true }

export const enabledBySettings = (installed: string[], ...files: J[]): string[] => {
  const on: J = Object.assign({}, ...files.map(f => f.enabledPlugins ?? {}))
  return installed.filter(k => on[k] === true)
}

export const governedServer = (srv: string, names: string[]) =>
  names.find(k => srv === sanitize(k) || (srv.startsWith('plugin_') && srv.endsWith('_' + sanitize(k))))

// Token cost estimation
export const listingCost = (text: string, name: string): number => {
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
export const costLabel = (c: Cost | undefined) =>
  !c ? '' : ' · ~' + short(c.tokens) + (c.onDemand ? ' when used' : '') + (c.hook ? ' +hook' : '')

export const mcpCosts = (tools: readonly { serverName: string; tokens: number; isLoaded: boolean }[]): Record<string, Cost> => {
  const out: Record<string, Cost> = {}
  for (const t of tools) {
    const k = t.serverName.split(':').pop() ?? t.serverName
    const was = out[k]
    out[k] = { tokens: (was?.tokens ?? 0) + t.tokens, onDemand: (was?.onDemand ?? true) && !t.isLoaded }
  }
  return out
}

// Spare detection
export const isSpare = (cfg: string, root: string) => norm(root).startsWith(norm(cfg) + BS + 'spares' + BS)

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

// Optional ~/.claude-toolkit/config.json: { preferMarketplaces, dedupePlugins, workflowHints }
let configP: Promise<ToolkitConfig> | undefined
const config = ($: $T): Promise<ToolkitConfig> => (configP ??= (async () => {
  const raw = await readJson($, join((await paths($)).lib, 'config.json'))
  return {
    preferMarketplaces: Array.isArray(raw.preferMarketplaces) ? raw.preferMarketplaces : CONFIG_DEFAULT.preferMarketplaces,
    dedupePlugins: raw.dedupePlugins !== false,
    workflowHints: raw.workflowHints !== false
  }
})())

// Worktree detection
export const mainFromGitFile = (text: string): string | undefined => {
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
  duplicates: string[]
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
  const cfg = await config($)
  const duplicates = cfg.dedupePlugins ? duplicateLosers(all, cfg.preferMarketplaces) : []
  const hidden = (k: string) => shadowedBy(k, mcpNames) || duplicates.includes(k)
  return (known = {
    duplicates,
    installed: all.filter(k => !hidden(k)),
    shadowed: all.filter(hidden),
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
  const skillFiles: [string, string][] = [...skillDirs].map(d => [join(d, 'SKILL.md'), d.split(BS).pop() ?? ''])
  const mdFiles: [string, string][] = [...(await md('commands')), ...(await md('agents'))].map(f => [f, (f.split(BS).pop() ?? '').slice(0, -3)])
  const files: [string, string][] = [...skillFiles, ...mdFiles]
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
})().catch((): Record<string, Cost> => ({})))

const serverCosts = async ($: $T): Promise<Record<string, Cost>> => {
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
  const inv = await inventory($)
  const cfg = await config($)
  const out: Record<string, Choice> = {}
  for (const [k, v] of Object.entries(raw)) {
    const c = asChoice(v)
    // presets may name plugins without a marketplace ("superpowers"); resolve them here
    if (c) out[k] = { ...c, plugins: resolvePluginIds(inv.installed, c.plugins, cfg.preferMarketplaces) }
  }
  return out
}

const usePreset = async ($: $T, name: string) => {
  const c = (await presets($))[name]
  if (!c) return false
  const rawPlugins: string[] = asChoice((await readJson($, await presetsFile($)))[name])?.plugins ?? []
  const missing = unresolvedPlugins((await inventory($)).installed, rawPlugins)
  if (missing.length) $.ui.toast('Preset "' + name + '": not installed, skipped: ' + missing.join(', ') + '.')
  return save($, { plugins: [...c.plugins], skills: [...c.skills], mcp: [...c.mcp] })
}

export const savePreset = async ($: $T, c: Choice, name?: string) => {
  const all = await readToEdit($, await presetsFile($))
  const presetName = name ?? (await $.ui.ask('Save as which preset name?', { options: ['Save'], header: 'Preset' })).trim()
  if (!presetName) return
  all[presetName] = c
  await writeJson($, await presetsFile($), all)
  $.ui.toast('Saved preset "' + presetName + '".')
}

export const renamePreset = async ($: $T, oldName: string, c: Choice) => {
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
export type ProjectType = 'flutter' | 'dart' | 'react-native' | 'android' | 'ios' | 'nodejs' | 'python' | 'rust' | 'go' | 'csharp' | 'unity' | 'nextjs' | 'sveltekit' | 'unknown'

export type ProjectRecommendations = {
  skills: string[]
  mcp: string[]
  plugins: string[] // bare names are fine; they are resolved to installed ids
  description: string
}

// Map of project type to recommended tools
export const projectRecommendations: Record<ProjectType, ProjectRecommendations> = {
  flutter: { skills: ['explain-code', 'search'], mcp: [], plugins: [], description: 'Flutter/Dart mobile/web application' },
  dart: { skills: ['explain-code', 'search'], mcp: [], plugins: [], description: 'Dart project' },
  'react-native': { skills: ['frontend-design', 'mobile-native', 'functions'], mcp: [], plugins: [], description: 'React Native mobile application' },
  android: { skills: ['mobile-native'], mcp: [], plugins: [], description: 'Android native development' },
  ios: { skills: ['mobile-native'], mcp: [], plugins: [], description: 'iOS native development' },
  nodejs: { skills: ['nodejs-best-practices', 'nodejs-backend-patterns', 'frontend-design'], mcp: [], plugins: [], description: 'Node.js backend development' },
  python: { skills: ['search'], mcp: [], plugins: [], description: 'Python project' },
  rust: { skills: ['search'], mcp: [], plugins: [], description: 'Rust project' },
  go: { skills: ['search'], mcp: [], plugins: [], description: 'Go project' },
  csharp: { skills: ['csharp-docs', 'csharp-async', 'csharp-xunit'], mcp: [], plugins: ['csharp-lsp'], description: 'C#/.NET project' },
  unity: {
    skills: ['unity-ui', 'unity-pipeline', 'unity-asset-transformer-toolkit', 'localize-unity-project', 'manage-cloud-build', 'csharp-docs', 'csharp-async', 'csharp-nunit'],
    mcp: [],
    plugins: ['unity', 'csharp-lsp'], // plugin "unity" from the unity-agent-plugin marketplace,
    description: 'Unity game project'
  },
  nextjs: { skills: ['next-best-practices', 'next-cache-components', 'frontend-design', 'shadcn'], mcp: [], plugins: [], description: 'Next.js application' },
  sveltekit: { skills: ['frontend-design'], mcp: [], plugins: [], description: 'SvelteKit application' },
  unknown: { skills: [], mcp: [], plugins: [], description: 'Generic project - select tools as needed' }
}

// Pure decision from the file names present and the contents of the few files that matter
export const classifyProject = (files: Set<string>, text: { pubspec?: string; packageJson?: string }): ProjectType => {
  if (files.has('ProjectSettings/ProjectVersion.txt')) return 'unity'
  if (files.has('pubspec.yaml')) return /^\s*(flutter|cupertino|material):/m.test(text.pubspec ?? '') ? 'flutter' : 'dart'
  if (text.packageJson) {
    try {
      const pkg = JSON.parse(text.packageJson)
      const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
      if (deps.includes('react-native')) return 'react-native'
      if (deps.includes('next')) return 'nextjs'
      if (deps.some(d => d === 'svelte' || d === '@sveltejs/kit')) return 'sveltekit'
    } catch { /* fall through to the generic checks */ }
  }
  if (files.has('build.gradle') || files.has('build.gradle.kts') || files.has('settings.gradle')) return 'android'
  if (files.has('Podfile')) return 'ios'
  if ([...files].some(f => f.endsWith('.csproj') || f.endsWith('.sln'))) return 'csharp'
  if (files.has('Cargo.toml')) return 'rust'
  if (files.has('go.mod')) return 'go'
  if (files.has('package.json')) return 'nodejs'
  if (files.has('requirements.txt') || files.has('setup.py') || files.has('pyproject.toml')) return 'python'
  return 'unknown'
}

// Detect project type from project files
export const detectProjectType = async ($: $T): Promise<ProjectType> => {
  const root = (await paths($)).root
  try {
    let top: string[] = []
    try { top = (await $.fs.list(root)).map(f => f.name) } catch { /* unreadable folder: fall back to probing */ }
    const files = new Set(top)
    for (const probe of ['pubspec.yaml', 'package.json', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'Podfile', 'Cargo.toml', 'go.mod', 'requirements.txt', 'setup.py', 'pyproject.toml'])
      if (!files.has(probe) && (await $.fs.exists(join(root, probe)))) files.add(probe)
    if (await $.fs.exists(join(root, 'ProjectSettings', 'ProjectVersion.txt'))) files.add('ProjectSettings/ProjectVersion.txt')
    return classifyProject(files, {
      pubspec: files.has('pubspec.yaml') ? await text($, join(root, 'pubspec.yaml')) : undefined,
      packageJson: files.has('package.json') ? await text($, join(root, 'package.json')) : undefined
    })
  } catch {
    return 'unknown'
  }
}

// Get AI-recommended presets for a detected project type
export const getRecommendedPresets = async ($: $T): Promise<{ recommendations: ProjectRecommendations; confidence: number }> => {
  const projectType = await detectProjectType($)
  // Confidence based on how specific the detection was
  return { recommendations: projectRecommendations[projectType], confidence: projectType === 'unknown' ? 0.3 : 0.8 }
}

export type Suggestion = { applied: boolean; recommendations: ProjectRecommendations }

// Show AI-powered preset suggestion
export const suggestPreset = async ($: $T): Promise<Suggestion | null> => {
  try {
    const { recommendations, confidence } = await getRecommendedPresets($)
    if (confidence < 0.5) {
      $.ui.toast('Unable to detect project type - showing generic options.')
      return null
    }
    const inv = await inventory($)
    const cfg = await config($)
    const resolved: ProjectRecommendations = {
      ...recommendations,
      plugins: resolvePluginIds(inv.installed, recommendations.plugins, cfg.preferMarketplaces)
    }
    const typeLabel = recommendations.description.split(' - ')[0] || 'detected'

    const proceed = await $.ui.ask(
      `AI detected a ${typeLabel} project. Apply recommended tools?`,
      { options: ['Apply Recommendations', 'Customize', 'Cancel'], header: 'AI Tool Suggestions' }
    )
    if (proceed === 'Cancel') return null
    if (proceed === 'Customize') return { applied: false, recommendations: resolved }

    await savePreset($, resolved, 'suggested: ' + typeLabel)
    await save($, merge(await own($), resolved))
    return { applied: true, recommendations: resolved }
  } catch (e) {
    $.ui.toast('Error analyzing project: ' + String(e))
    return null
  }
}

// ---------------------------------------------------------------------------
// Workflows: a message like "let's brainstorm a save system" points at a set of
// plugins. Plugins only load in a new chat, so the practical design is:
//   * keep the plugins you always want (for example superpowers) in defaults.json
//   * for anything you keep off, show a one-line hint and add it from the panel
// ---------------------------------------------------------------------------
export type WorkflowType = 'brainstorming' | 'implementation' | 'research' | 'review' | 'debug'

type WorkflowDef = { description: string; plugins: string[]; skills: string[]; strong: string[]; words: string[] }

export const workflowDefs: Record<WorkflowType, WorkflowDef> = {
  debug: {
    description: 'Bug investigation and debugging',
    plugins: ['superpowers'],
    skills: ['superpowers:systematic-debugging', 'compound-engineering:ce-debug'],
    strong: ['debug', 'stack trace', 'traceback', 'exception', 'crash', 'segfault', 'regression', "doesn't work", 'not working'],
    words: ['bug', 'error', 'fail', 'broken', 'fix', 'issue', 'wrong', 'unexpected']
  },
  review: {
    description: 'Code review and quality assessment',
    plugins: ['compound-engineering', 'claude-security'],
    skills: ['compound-engineering:ce-code-review', 'claude-security:claude-security'],
    strong: ['code review', 'review this', 'review my', 'audit', 'pull request', 'security review', 'vulnerab'],
    words: ['review', 'check', 'assess', 'quality', 'lint', 'smell', 'security']
  },
  brainstorming: {
    description: 'Creative ideation and plan generation',
    plugins: ['superpowers'],
    skills: ['superpowers:brainstorming', 'superpowers:writing-plans'],
    strong: ['brainstorm', 'think through', 'come up with', 'ideate', "let's design", 'design a', 'what if'],
    words: ['idea', 'explore', 'design', 'plan', 'spec', 'architect', 'approach', 'option', 'proposal']
  },
  research: {
    description: 'Codebase exploration and information gathering',
    plugins: ['compound-engineering', 'context7'],
    skills: ['compound-engineering:ce-web-researcher', 'compound-engineering:ce-repo-research-analyst'],
    strong: ['research', 'investigate', 'compare', 'benchmark', 'how does', 'literature'],
    words: ['find', 'search', 'look up', 'analy', 'understand', 'explain', 'docs', 'documentation', 'survey']
  },
  implementation: {
    description: 'Feature implementation and code development',
    plugins: ['superpowers', 'feature-dev'],
    skills: ['feature-dev:feature-dev', 'superpowers:test-driven-development'],
    strong: ['implement', 'refactor', 'add a feature', 'build a', 'build me'],
    words: ['build', 'create', 'write', 'add', 'feature', 'endpoint', 'component', 'function', 'migrate', 'test']
  }
}

// More specific workflows come first so they win ties
const WORKFLOW_ORDER: WorkflowType[] = ['debug', 'review', 'brainstorming', 'research', 'implementation']

const hasWord = (msg: string, w: string) => new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(msg)

export const scoreWorkflow = (message: string, wf: WorkflowType): number => {
  const m = message.toLowerCase()
  const d = workflowDefs[wf]
  return d.strong.filter(w => hasWord(m, w)).length * 3 + d.words.filter(w => hasWord(m, w)).length
}

// Needs a score of 2 or more (one strong phrase, or two plain words) to say anything
export const detectWorkflow = (message: string): { workflow: WorkflowType; score: number; confidence: number } | null => {
  let best: { workflow: WorkflowType; score: number } | undefined
  for (const workflow of WORKFLOW_ORDER) {
    const score = scoreWorkflow(message, workflow)
    if (score > (best?.score ?? 0)) best = { workflow, score }
  }
  if (!best || best.score < 2) return null
  return { ...best, confidence: Math.min(0.95, 0.35 + best.score * 0.15) }
}

export const workflowPluginIds = (installed: string[], wf: WorkflowType, prefer: string[] = DEFAULT_PREFER) =>
  resolvePluginIds(installed, workflowDefs[wf].plugins, prefer)

const hinted = new Set<string>()

const hintWorkflow = async ($: $T, prompt: unknown) => {
  if (typeof prompt !== 'string' || prompt.length < 12) return
  const cfg = await config($)
  if (!cfg.workflowHints) return
  const hit = detectWorkflow(prompt)
  if (!hit || hinted.has(hit.workflow)) return
  const inv = await inventory($)
  const now = await current($)
  const missing = workflowPluginIds(inv.installed, hit.workflow, cfg.preferMarketplaces).filter(id => !now.plugins.includes(id))
  hinted.add(hit.workflow)
  if (!missing.length) return // everything it needs is already on
  $.ui.toast('This looks like ' + hit.workflow + '. Off here: ' + missing.map(pluginName).join(', ') + '. /tool-config > Presets > Workflows adds it for the next chat.')
}

// Add the plugins a workflow needs to this project (applies in a new chat)
const addWorkflow = async ($: $T, wf: WorkflowType) => {
  const inv = await inventory($)
  const cfg = await config($)
  const ids = workflowPluginIds(inv.installed, wf, cfg.preferMarketplaces)
  if (!ids.length) {
    $.ui.toast('No installed plugin provides the ' + wf + ' workflow (' + workflowDefs[wf].plugins.join(', ') + ').')
    return false
  }
  const base = (await resolve($))?.[0] ?? (await unchosen($))
  const ok = await save($, merge(base, { plugins: ids }))
  if (ok) $.ui.toast(wf + ': added ' + ids.map(pluginName).join(', ') + '. Press Apply; plugins load in a new chat.')
  return ok
}

// ---------------------------------------------------------------------------
// Doctor: read-only report on plugin clutter. It never deletes anything.
// ---------------------------------------------------------------------------
export type DoctorInput = {
  installed: string[]
  marketplaces: string[]
  cache: string[]
  data: string[]
  prefer?: string[]
  globalSkills?: string[]
  skillTokens?: Record<string, number>
}

export type SkillGroup = { prefix: string; count: number; tokens: number }

export type DoctorReport = {
  duplicates: Record<string, string[]>
  staleTemp: string[]
  unusedMarketplaces: string[]
  orphanCache: string[]
  orphanData: string[]
  skillGroups: SkillGroup[]
}

// plugins/data/<plugin>-<marketplace>
export const dataDirFor = (id: string) => pluginName(id) + '-' + pluginMarket(id)

export const prefixGroups = (names: string[], tokens: Record<string, number> = {}, min = 5): SkillGroup[] => {
  const by = new Map<string, string[]>()
  for (const n of names) {
    const prefix = n.split('-')[0] ?? n
    if (prefix === n) continue
    by.set(prefix, [...(by.get(prefix) ?? []), n])
  }
  return [...by]
    .filter(([, g]) => g.length >= min)
    .map(([prefix, g]) => ({ prefix, count: g.length, tokens: sum(g.map(n => tokens[n] ?? 0)) }))
    .sort((a, b) => b.count - a.count)
}

export const diagnose = (i: DoctorInput): DoctorReport => {
  const markets = new Set(i.installed.map(pluginMarket))
  const owned = new Set(i.installed.map(dataDirFor))
  const isTemp = (n: string) => /^temp_git_/.test(n)
  return {
    duplicates: duplicateGroups(i.installed, i.prefer),
    staleTemp: i.cache.filter(isTemp),
    unusedMarketplaces: i.marketplaces.filter(m => !markets.has(m)),
    orphanCache: i.cache.filter(n => !isTemp(n) && !markets.has(n)),
    orphanData: i.data.filter(n => !owned.has(n)),
    skillGroups: prefixGroups(i.globalSkills ?? [], i.skillTokens)
  }
}

export const formatDoctor = (r: DoctorReport): string => {
  const L: string[] = ['Tool Config doctor (read-only: nothing was changed)', '']
  const dupes = Object.entries(r.duplicates)
  L.push('Duplicate plugins: ' + (dupes.length ? dupes.length : 'none'))
  for (const [n, g] of dupes) L.push('  ' + n + ': keep ' + g[0] + '; remove ' + g.slice(1).join(', ') + '  (/plugin uninstall <id>)')
  L.push('', 'Stale install clones (cache/temp_git_*): ' + (r.staleTemp.length || 'none'))
  if (r.staleTemp.length) L.push('  Close Claude Code, then: node scripts/toolkit.mjs prune --apply')
  L.push('', 'Marketplaces with no installed plugin: ' + (r.unusedMarketplaces.length || 'none'))
  for (const m of r.unusedMarketplaces) L.push('  ' + m + '  (/plugin marketplace remove ' + m + ')')
  L.push('', 'Cache folders no installed plugin uses: ' + (r.orphanCache.length || 'none'))
  for (const c of r.orphanCache) L.push('  ' + c)
  L.push('', 'Plugin data folders with no installed owner: ' + (r.orphanData.length || 'none'))
  for (const d of r.orphanData) L.push('  ' + d)
  if (r.orphanData.length) L.push('  Back these up before deleting: some plugins keep their database here.')
  L.push('', 'Skill bundles (5+ skills sharing a prefix):' + (r.skillGroups.length ? '' : ' none'))
  for (const g of r.skillGroups) L.push('  ' + g.prefix + '-*  ' + g.count + ' skills' + (g.tokens ? ', ~' + short(g.tokens) + ' tokens' : ''))
  if (r.skillGroups.length) L.push('  Park what you do not use daily: node scripts/toolkit.mjs skills --apply')
  return L.join('\n')
}

const runDoctor = async ($: $T): Promise<string> => {
  const p = await paths($)
  const base = join(p.cfg, 'plugins')
  const cfg = await config($)
  const inv = await inventory($, true)
  const installed = Object.keys((await readJson($, join(base, 'installed_plugins.json'))).plugins ?? {})
  const costs = await fileCosts($)
  const skillTokens: Record<string, number> = {}
  for (const n of inv.globalSkills) skillTokens[n] = costs['skill:' + n]?.tokens ?? 0
  return formatDoctor(diagnose({
    installed,
    marketplaces: await dirs($, join(base, 'marketplaces')),
    cache: await dirs($, join(base, 'cache')),
    data: await dirs($, join(base, 'data')),
    prefer: cfg.preferMarketplaces,
    globalSkills: inv.globalSkills,
    skillTokens
  }))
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

  const wanted = now.mcp.filter(x => !before.mcp.includes(x) && governed.has(x))
  const connected = await Promise.all(wanted.map(async s => {
    try { return (await $.mcp.connect(s)).isConnected } catch { return false }
  }))
  const failed = wanted.filter((_, i) => !connected[i])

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
  configP = undefined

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
// Forget everything read from disk (tests build a fresh fake machine per test)
export const resetCaches = () => {
  P = undefined
  choices = undefined
  configP = undefined
  candidatesP = undefined
  known = undefined
  costsP = undefined
  seenRoot = undefined
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'tool-config', description: 'Pick plugins, skills and MCP servers for this project' })
    await $.command.register({ name: 'tool-config-doctor', description: 'Report duplicate plugins, stale caches and skill bundles (read-only)' })
    const res = await next(e)
    const eff = await current($)
    await update($, applied, () => JSON.stringify(eff))
    seenRoot = undefined
    followSoon($, 1500)
    return res
  })

  on('classic.CwdChanged', async ($, e, next) => { const res = await next(e); followSoon($); return res })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      followSoon($)
      hintWorkflow($, e.text).catch(() => { /* hints are optional */ })
    }
    return next(e)
  })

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
    configP = undefined
    await inventory($, true)
    if (!(await resolve($))) await update($, tab, () => 'preset')
    await $.ui.open({ id: PANE, title: 'Tool Config', focus: true, closeOnEscape: true })
    return { text: 'Tool Config opened.' }
  })

  on('command.run', { command: 'tool-config-doctor' }, async $ => {
    configP = undefined
    costsP = undefined
    return { text: await runDoctor($) }
  })

  on('ui.render', { component: 'Pane' }, async ($, e) => {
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
        if (ok) {
          const next = stateOf(r.kind, r.name, n, nd)
          $.ui.toast(nice(r.name) + (next === 'all' ? ' is now on in all projects.' : next === 'on' ? ' saved for this project.' : ' is now off.'))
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
              if (!pc) return null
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
              const currentChoice = (await resolve($))?.[0] ?? await unchosen($)
              await savePreset($, currentChoice as Choice)
              bump()
            }}><Text>{'+ Save this folder as a preset'}</Text></Button>
            <Button key="ai-suggest" plain onPress={async () => {
              const result = await suggestPreset($)
              if (result?.applied) bump()
            }}><Text dimColor>🤖 AI Suggest</Text></Button>
          </Box>
          <Box flexDirection="column" marginTop={1}>
            <Text dimColor>Workflows: add the plugins a kind of task needs</Text>
            {(Object.keys(workflowDefs) as WorkflowType[]).map(w => (
              <Button key={'wf:' + w} plain onPress={async () => { await addWorkflow($, w); await bump() }}>
                <Text>{'+ ' + w}</Text>
                <Text dimColor>{' · ' + workflowDefs[w].description}</Text>
              </Button>
            ))}
          </Box>
          <Text dimColor>Pick a preset, fine-tune in the other tabs, then Apply. Press (rename) on a preset to rename it.</Text>
          <Text dimColor>Duplicate plugins and stale caches: run /tool-config-doctor.</Text>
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