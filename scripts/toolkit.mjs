#!/usr/bin/env node
// Housekeeping for a Claude Code setup that has grown too big.
// Zero dependencies (Node 18+). Every command is a dry run unless you add --apply.
//
//   node scripts/toolkit.mjs audit              report only
//   node scripts/toolkit.mjs presets [--apply]  install presets/ and the always-on "core" defaults
//   node scripts/toolkit.mjs skills  [--apply]  park unused skill bundles; stack skills go to the toolkit library
//   node scripts/toolkit.mjs restore [--apply]  undo the last "skills" run
//   node scripts/toolkit.mjs prune   [--apply]  remove stale plugins/cache/temp_git_* clones
//   node scripts/toolkit.mjs routing [--apply]  add the skill-routing block to ~/.claude/CLAUDE.md
//   node scripts/toolkit.mjs all     [--apply]  presets + skills + prune + routing
//
// Options: --home <dir> (default: your home), --config <dir> (default: ~/.claude), --force
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..')

// ---------------------------------------------------------------- plan data
export const DEFAULT_PLAN = {
  // never moved, whatever the other lists say
  keep: [
    'find-skills', 'skill-creator', 'file-reading', 'pdf-reading', 'docx', 'pdf', 'pptx', 'xlsx', 'frontend-design',
    'web-design-guidelines', 'accessibility', 'explain-code', 'codebase-visualizer', 'doc-coauthoring', 'mcp-builder',
    'security-audit', 'project-auditor-fixes', 'ui-test', 'agent-browser', 'synced'
  ],
  // not needed day to day: moved to <config>/skills-archive
  archivePrefixes: ['gws-', 'recipe-', 'persona-'],
  archiveNames: [
    'manga-narration', 'algorithmic-art', 'slack-gif-creator', 'theme-factory', 'brand-guidelines', 'canvas-design',
    'internal-comms', 'web-artifacts-builder', 'product-self-knowledge', 'browser', 'browserbase-cli', 'cookie-sync'
  ],
  // stack-specific: moved to ~/.claude-toolkit/skills-library, where /tool-config links them per project
  libraryPrefixes: ['csharp-', 'nodejs-', 'prisma-', 'next-', 'vercel-'],
  libraryNames: [
    'unity-pipeline', 'localize-unity-project', 'manage-cloud-build', 'fix-3d-physics-collisions', 'build-multiplayer-game',
    'create-xr', 'hono', 'better-auth-best-practices', 'shadcn', 'turborepo', 'seo', 'mobile-native'
  ]
}

const ROUTING_START = '<!-- tool-config:routing:start -->'
const ROUTING_END = '<!-- tool-config:routing:end -->'
const DEFAULT_PREFER = ['claude-plugins-official', 'anthropic-plugin-directory']

// ---------------------------------------------------------------- pure logic (exported for tests)
export const pluginName = id => id.split('@')[0]
export const pluginMarket = id => (id.includes('@') ? id.slice(id.indexOf('@') + 1) : '')
const rank = (m, prefer) => { const i = prefer.indexOf(m); return i >= 0 ? i : m === 'inline' ? 10000 : 1000 }
export const bestFirst = (ids, prefer = DEFAULT_PREFER) =>
  [...ids].sort((a, b) => rank(pluginMarket(a), prefer) - rank(pluginMarket(b), prefer) || a.localeCompare(b))

export function duplicateGroups(ids, prefer = DEFAULT_PREFER) {
  const by = {}
  for (const id of ids) (by[pluginName(id)] ??= []).push(id)
  return Object.fromEntries(Object.entries(by).filter(([, g]) => g.length > 1).map(([n, g]) => [n, bestFirst(g, prefer)]))
}

export const dataDirFor = id => pluginName(id) + '-' + pluginMarket(id)

export function prefixGroups(names, min = 5) {
  const by = new Map()
  for (const n of names) {
    const p = n.split('-')[0]
    if (p === n) continue
    by.set(p, (by.get(p) ?? 0) + 1)
  }
  return [...by].filter(([, c]) => c >= min).map(([prefix, count]) => ({ prefix, count })).sort((a, b) => b.count - a.count)
}

export function diagnose({ installed, marketplaces, cache, data, prefer }) {
  const markets = new Set(installed.map(pluginMarket))
  const owned = new Set(installed.map(dataDirFor))
  const temp = n => /^temp_git_/.test(n)
  return {
    duplicates: duplicateGroups(installed, prefer),
    staleTemp: cache.filter(temp),
    unusedMarketplaces: marketplaces.filter(m => !markets.has(m)),
    orphanCache: cache.filter(n => !temp(n) && !markets.has(n)),
    orphanData: data.filter(n => !owned.has(n))
  }
}

export function planSkills(names, plan = DEFAULT_PLAN) {
  const keep = new Set(plan.keep)
  const starts = (n, list) => list.some(p => n.startsWith(p))
  const moves = []
  const review = []
  for (const name of names) {
    if (keep.has(name)) continue
    if (plan.archiveNames.includes(name) || starts(name, plan.archivePrefixes)) moves.push({ name, to: 'archive' })
    else if (plan.libraryNames.includes(name) || starts(name, plan.libraryPrefixes)) moves.push({ name, to: 'library' })
    else if (['functions', 'search', 'fetch'].includes(name)) review.push(name) // purpose unclear from the name
  }
  return { moves, review }
}

export function mergeChoice(a = {}, b = {}) {
  const u = k => [...new Set([...(a[k] ?? []), ...(b[k] ?? [])])]
  return { plugins: u('plugins'), skills: u('skills'), mcp: u('mcp') }
}

export function withRoutingBlock(existing, block) {
  const body = `${ROUTING_START}\n${block.trim()}\n${ROUTING_END}`
  const a = existing.indexOf(ROUTING_START)
  const b = existing.indexOf(ROUTING_END)
  if (a >= 0 && b > a) return existing.slice(0, a) + body + existing.slice(b + ROUTING_END.length)
  return (existing.trimEnd() ? existing.trimEnd() + '\n\n' : '') + body + '\n'
}

// ---------------------------------------------------------------- filesystem helpers
const readJson = (p, fallback = {}) => { try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) } catch { return fallback } }
const exists = p => { try { fs.lstatSync(p); return true } catch { return false } }
const dirsOf = p => { try { return fs.readdirSync(p, { withFileTypes: true }).filter(d => !d.name.startsWith('.') && (d.isDirectory() || d.isSymbolicLink())).map(d => d.name).sort() } catch { return [] } }
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-')

function ctxFrom(argv) {
  const flags = new Set(argv.filter(a => a.startsWith('--') && !['--home', '--config'].includes(a)))
  const val = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
  const home = val('--home') ?? process.env.USERPROFILE ?? process.env.HOME ?? os.homedir()
  const cfg = val('--config') ?? (val('--home') ? path.join(home, '.claude') : process.env.CLAUDE_CONFIG_DIR ?? path.join(home, '.claude'))
  return { apply: flags.has('--apply'), force: flags.has('--force'), home, cfg, lib: path.join(home, '.claude-toolkit'), repo: REPO }
}

// ---------------------------------------------------------------- commands
function audit(c, log) {
  const skills = dirsOf(path.join(c.cfg, 'skills'))
  const plan = planSkills(skills, mergePlan(c))
  const base = path.join(c.cfg, 'plugins')
  const installed = Object.keys(readJson(path.join(base, 'installed_plugins.json')).plugins ?? {})
  const prefer = readJson(path.join(c.lib, 'config.json')).preferMarketplaces ?? DEFAULT_PREFER
  const r = diagnose({ installed, marketplaces: dirsOf(path.join(base, 'marketplaces')), cache: dirsOf(path.join(base, 'cache')), data: dirsOf(path.join(base, 'data')), prefer })

  log(`Skills in ${path.join(c.cfg, 'skills')}: ${skills.length}`)
  for (const g of prefixGroups(skills)) log(`  ${g.prefix}-*  ${g.count}`)
  const arch = plan.moves.filter(m => m.to === 'archive').length
  const lib = plan.moves.filter(m => m.to === 'library').length
  log(`  would archive ${arch}, move ${lib} stack skills to the library, keep ${skills.length - arch - lib}`)
  if (plan.review.length) log(`  check what these do before deciding: ${plan.review.join(', ')}`)

  const dupes = Object.entries(r.duplicates)
  log(`\nDuplicate plugins: ${dupes.length || 'none'}`)
  for (const [n, g] of dupes) log(`  ${n}: keep ${g[0]}; uninstall ${g.slice(1).join(', ')}   (/plugin uninstall <id>)`)
  log(`\nStale install clones: ${r.staleTemp.length || 'none'}${r.staleTemp.length ? '   (node scripts/toolkit.mjs prune --apply, with Claude Code closed)' : ''}`)
  log(`Marketplaces with no installed plugin: ${r.unusedMarketplaces.length || 'none'}`)
  for (const m of r.unusedMarketplaces) log(`  ${m}   (/plugin marketplace remove ${m})`)
  log(`Cache folders nothing uses: ${r.orphanCache.length || 'none'}`)
  for (const m of r.orphanCache) log(`  ${m}`)
  log(`Plugin data folders with no installed owner: ${r.orphanData.length || 'none'}`)
  for (const m of r.orphanData) log(`  ${m}`)
  if (r.orphanData.length) log('  Back these up first: some plugins keep a database in plugins/data.')
  return 0
}

function mergePlan(c) {
  const o = readJson(path.join(c.lib, 'skills-plan.json'))
  return { ...DEFAULT_PLAN, ...Object.fromEntries(Object.entries(o).filter(([k, v]) => k in DEFAULT_PLAN && Array.isArray(v))) }
}

function skills(c, log) {
  const root = path.join(c.cfg, 'skills')
  const { moves, review } = planSkills(dirsOf(root), mergePlan(c))
  const dest = to => (to === 'archive' ? path.join(c.cfg, 'skills-archive') : path.join(c.lib, 'skills-library'))
  log(`${c.apply ? 'Moving' : 'Would move'} ${moves.length} skills (nothing is deleted):`)
  const done = []
  for (const m of moves) {
    const from = path.join(root, m.name)
    const to = path.join(dest(m.to), m.name)
    const label = `  ${m.name} -> ${m.to === 'archive' ? 'skills-archive' : '.claude-toolkit/skills-library'}`
    if (exists(to)) { log(label + '   SKIPPED: destination exists'); continue }
    if (!c.apply) { log(label); continue }
    try {
      fs.mkdirSync(dest(m.to), { recursive: true })
      fs.renameSync(from, to)
      done.push({ name: m.name, from, to })
      log(label)
    } catch (e) { log(label + `   FAILED: ${e.code ?? e.message}`) }
  }
  if (review.length) log(`Left alone, check what they do: ${review.join(', ')}`)
  if (c.apply && done.length) {
    const logFile = path.join(c.cfg, 'skills-archive', `.moves-${stamp()}.json`)
    fs.mkdirSync(path.dirname(logFile), { recursive: true })
    fs.writeFileSync(logFile, JSON.stringify(done, null, 2))
    log(`Undo with: node scripts/toolkit.mjs restore --apply   (log: ${logFile})`)
  }
  if (!c.apply) log('\nDry run. Add --apply to do it.')
  return 0
}

function restore(c, log) {
  const dir = path.join(c.cfg, 'skills-archive')
  const logs = (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter(f => /^\.moves-.*\.json$/.test(f)).sort()
  if (!logs.length) { log('No skills run to undo.'); return 0 }
  const file = path.join(dir, logs.at(-1))
  const moves = readJson(file, [])
  log(`${c.apply ? 'Restoring' : 'Would restore'} ${moves.length} skills from ${logs.at(-1)}:`)
  for (const m of moves) {
    if (exists(m.from)) { log(`  ${m.name}   SKIPPED: a skill with that name is back already`); continue }
    if (!exists(m.to)) { log(`  ${m.name}   SKIPPED: not found at ${m.to}`); continue }
    if (c.apply) fs.renameSync(m.to, m.from)
    log(`  ${m.name}`)
  }
  if (c.apply) fs.renameSync(file, file.replace(/\.json$/, '.undone'))
  else log('\nDry run. Add --apply to do it.')
  return 0
}

function claudeRunning() {
  try {
    if (process.platform === 'win32') return /claude\.exe/i.test(execFileSync('tasklist', ['/FI', 'IMAGENAME eq claude.exe'], { encoding: 'utf8' }))
    execFileSync('pgrep', ['-x', 'claude'], { stdio: 'ignore' })
    return true
  } catch { return false }
}

function prune(c, log, running = claudeRunning) {
  const cache = path.join(c.cfg, 'plugins', 'cache')
  const old = dirsOf(cache).filter(n => /^temp_git_/.test(n)).filter(n => {
    try { return Date.now() - fs.statSync(path.join(cache, n)).mtimeMs > 10 * 60 * 1000 } catch { return false }
  })
  log(`${c.apply ? 'Removing' : 'Would remove'} ${old.length} stale clone folder(s) in plugins/cache (older than 10 minutes):`)
  for (const n of old) log('  ' + n)
  if (c.apply && old.length) {
    if (!c.force && running()) { log('Claude Code is running. Close it first, or pass --force.'); return 1 }
    for (const n of old) fs.rmSync(path.join(cache, n), { recursive: true, force: true })
  }
  if (!c.apply) log('\nDry run. Add --apply to do it.')
  return 0
}

function backup(file, log) {
  if (!exists(file)) return
  const to = `${file}.bak-${stamp()}`
  fs.copyFileSync(file, to)
  log(`  backup: ${to}`)
}

function presets(c, log) {
  const dir = path.join(c.repo, 'presets')
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort() : []
  const presetsFile = path.join(c.lib, 'presets.json')
  const defaultsFile = path.join(c.lib, 'defaults.json')
  const all = readJson(presetsFile)
  let defaults = readJson(defaultsFile)
  const verb = c.apply ? 'Installing' : 'Would install'
  for (const f of files) {
    const name = f.replace(/\.json$/, '')
    const body = readJson(path.join(dir, f))
    const choice = { plugins: body.plugins ?? [], skills: body.skills ?? [], mcp: body.mcp ?? [], metadata: { created: Date.now(), description: body.description ?? '' } }
    if (name === 'core') {
      defaults = { ...mergeChoice(defaults, choice) }
      log(`  ${verb} defaults (always on): ${choice.plugins.length} plugins, ${choice.skills.length} skills`)
    } else if (name in all && !c.force) {
      log(`  preset "${name}" exists, left as is (use --force to replace)`)
    } else {
      all[name] = choice
      log(`  ${verb} preset "${name}": ${choice.plugins.length} plugins, ${choice.skills.length} skills, ${choice.mcp.length} MCP`)
    }
  }
  const configFile = path.join(c.lib, 'config.json')
  const seedConfig = !exists(configFile)
  if (seedConfig) log('  Creating config.json (duplicate-plugin handling and workflow hints on)')
  if (c.apply) {
    fs.mkdirSync(c.lib, { recursive: true })
    backup(presetsFile, log); backup(defaultsFile, log)
    fs.writeFileSync(presetsFile, JSON.stringify(all, null, 2) + '\n')
    fs.writeFileSync(defaultsFile, JSON.stringify(defaults, null, 2) + '\n')
    if (seedConfig) fs.writeFileSync(configFile, JSON.stringify({ preferMarketplaces: DEFAULT_PREFER, dedupePlugins: true, workflowHints: true }, null, 2) + '\n')
  } else log('\nDry run. Add --apply to do it.')
  return 0
}

function routing(c, log) {
  const src = path.join(c.repo, 'routing', 'CLAUDE.routing.md')
  const target = path.join(c.cfg, 'CLAUDE.md')
  const next = withRoutingBlock(fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '', fs.readFileSync(src, 'utf8'))
  log(`${c.apply ? 'Updating' : 'Would update'} ${target} (only the block between the tool-config markers)`)
  if (c.apply) { backup(target, log); fs.mkdirSync(c.cfg, { recursive: true }); fs.writeFileSync(target, next) }
  else log('\nDry run. Add --apply to do it.')
  return 0
}

export function main(argv, log = console.log, hooks = {}) {
  const [cmd = 'help', ...rest] = argv
  const c = ctxFrom(rest)
  const table = {
    audit: () => audit(c, log),
    doctor: () => audit(c, log),
    skills: () => skills(c, log),
    restore: () => restore(c, log),
    prune: () => prune(c, log, hooks.running),
    presets: () => presets(c, log),
    routing: () => routing(c, log),
    all: () => [presets, skills, prune, routing].map(f => { log(`\n== ${f.name} ==`); return f(c, log) }).find(code => code) ?? 0
  }
  if (!table[cmd]) {
    log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter(l => l.startsWith('//')).map(l => l.slice(3)).join('\n'))
    return cmd === 'help' ? 0 : 1
  }
  return table[cmd]()
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)))
