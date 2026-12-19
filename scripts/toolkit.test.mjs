import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { main, planSkills, diagnose, withRoutingBlock, mergeChoice, duplicateGroups } from './toolkit.mjs'

const write = (p, t = '') => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t) }

// a throwaway home that looks like the real thing
function home() {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-'))
  const skills = ['docx', 'pdf', 'find-skills', 'search', 'csharp-async', 'csharp-docs', 'unity-pipeline', 'hono', 'manga-narration',
    ...Array.from({ length: 6 }, (_, i) => 'gws-x' + i), ...Array.from({ length: 5 }, (_, i) => 'recipe-y' + i), 'persona-lead']
  for (const s of skills) write(path.join(h, '.claude', 'skills', s, 'SKILL.md'), '---\ndescription: d\n---\n')
  const ids = ['superpowers@claude-plugins-official', 'superpowers@inline', 'claude-mem@thedotmack', 'claude-mem@inline', 'dinoctor@dinoctor']
  write(path.join(h, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: Object.fromEntries(ids.map(i => [i, []])) }))
  for (const m of ['dinoctor', 'thedotmack', 'unused-market']) write(path.join(h, '.claude', 'plugins', 'marketplaces', m, 'x'))
  for (const m of ['claude-plugins-official', 'thedotmack', 'dinoctor', 'leftover']) write(path.join(h, '.claude', 'plugins', 'cache', m, 'x'))
  for (const d of ['superpowers-inline', 'claude-mem-thedotmack', 'ghost-data']) write(path.join(h, '.claude', 'plugins', 'data', d, 'x'))
  write(path.join(h, '.claude', 'plugins', 'cache', 'temp_git_1_old', 'x'))
  write(path.join(h, '.claude', 'plugins', 'cache', 'temp_git_2_new', 'x'))
  const old = new Date(Date.now() - 3600_000)
  fs.utimesSync(path.join(h, '.claude', 'plugins', 'cache', 'temp_git_1_old'), old, old)
  return h
}
const run = (h, args, hooks) => { const out = []; const code = main([...args, '--home', h], l => out.push(l), hooks); return { code, text: out.join('\n') } }
const skillsLeft = h => fs.readdirSync(path.join(h, '.claude', 'skills')).sort()

test('audit reports duplicates, bundles and clutter without touching anything', () => {
  const h = home()
  const before = skillsLeft(h)
  const { code, text } = run(h, ['audit'])
  assert.equal(code, 0)
  assert.match(text, /gws-\*  6/)
  assert.match(text, /superpowers: keep superpowers@claude-plugins-official; uninstall superpowers@inline/)
  assert.match(text, /claude-mem: keep claude-mem@thedotmack; uninstall claude-mem@inline/)
  assert.match(text, /Stale install clones: 2/)
  assert.match(text, /unused-market/)
  assert.match(text, /leftover/)
  assert.match(text, /ghost-data/)
  assert.match(text, /check what these do[^\n]*search/)
  assert.deepEqual(skillsLeft(h), before)
})

test('skills: dry run moves nothing; apply parks bundles and stack skills; restore undoes it', () => {
  const h = home()
  const before = skillsLeft(h)
  run(h, ['skills'])
  assert.deepEqual(skillsLeft(h), before)

  const r = run(h, ['skills', '--apply'])
  assert.match(r.text, /Undo with/)
  assert.deepEqual(skillsLeft(h), ['docx', 'find-skills', 'pdf', 'search'])
  const arch = fs.readdirSync(path.join(h, '.claude', 'skills-archive')).filter(f => !f.startsWith('.'))
  assert.ok(arch.includes('gws-x0') && arch.includes('persona-lead') && arch.includes('manga-narration'))
  const lib = fs.readdirSync(path.join(h, '.claude-toolkit', 'skills-library')).sort()
  assert.deepEqual(lib, ['csharp-async', 'csharp-docs', 'hono', 'unity-pipeline'])

  run(h, ['restore'])
  assert.ok(!skillsLeft(h).includes('hono'))
  const back = run(h, ['restore', '--apply'])
  assert.deepEqual(skillsLeft(h), [...before].sort())
  assert.ok(!back.text.includes('FAILED'))
  assert.equal(run(h, ['restore']).text, 'No skills run to undo.')
})

test('skills: an existing destination is never overwritten', () => {
  const h = home()
  write(path.join(h, '.claude', 'skills-archive', 'gws-x0', 'marker'), 'mine')
  const r = run(h, ['skills', '--apply'])
  assert.match(r.text, /gws-x0 -> skills-archive\s+SKIPPED/)
  assert.ok(fs.existsSync(path.join(h, '.claude', 'skills', 'gws-x0')))
  assert.equal(fs.readFileSync(path.join(h, '.claude', 'skills-archive', 'gws-x0', 'marker'), 'utf8'), 'mine')
})

test('skills that are links (shortcuts to another folder) move as links and the target is untouched', () => {
  const h = home()
  const target = path.join(h, 'elsewhere', 'gws-real')
  write(path.join(target, 'SKILL.md'), 'real')
  fs.symlinkSync(target, path.join(h, '.claude', 'skills', 'gws-link'), 'junction')
  run(h, ['skills', '--apply'])
  const moved = path.join(h, '.claude', 'skills-archive', 'gws-link')
  assert.ok(fs.lstatSync(moved).isSymbolicLink())
  assert.equal(fs.readFileSync(path.join(moved, 'SKILL.md'), 'utf8'), 'real')
  assert.ok(fs.existsSync(path.join(target, 'SKILL.md')), 'the folder it pointed at is still there')
  assert.ok(!fs.existsSync(path.join(h, '.claude', 'skills', 'gws-link')))
  run(h, ['restore', '--apply'])
  assert.ok(fs.lstatSync(path.join(h, '.claude', 'skills', 'gws-link')).isSymbolicLink())
})

test('skills-plan.json can change the plan', () => {
  const h = home()
  write(path.join(h, '.claude-toolkit', 'skills-plan.json'), JSON.stringify({ keep: ['gws-x0'], archivePrefixes: ['gws-'] }))
  run(h, ['skills', '--apply'])
  assert.ok(skillsLeft(h).includes('gws-x0'))
  assert.ok(!skillsLeft(h).includes('gws-x1'))
})

test('prune removes only old temp clones, and not while Claude is running', () => {
  const h = home()
  const cache = path.join(h, '.claude', 'plugins', 'cache')
  assert.match(run(h, ['prune']).text, /Would remove 1 .*temp_git_1_old/s)
  assert.ok(fs.existsSync(path.join(cache, 'temp_git_1_old')))

  const blocked = run(h, ['prune', '--apply'], { running: () => true })
  assert.equal(blocked.code, 1)
  assert.ok(fs.existsSync(path.join(cache, 'temp_git_1_old')))

  const ok = run(h, ['prune', '--apply'], { running: () => false })
  assert.equal(ok.code, 0)
  assert.ok(!fs.existsSync(path.join(cache, 'temp_git_1_old')))
  assert.ok(fs.existsSync(path.join(cache, 'temp_git_2_new')), 'a clone from the last few minutes may be in progress')
  assert.ok(fs.existsSync(path.join(cache, 'thedotmack')), 'real caches are untouched')
})

test('presets: core becomes defaults, the rest become presets, existing ones are kept', () => {
  const h = home()
  write(path.join(h, '.claude-toolkit', 'presets.json'), JSON.stringify({ unity: { plugins: ['mine'], skills: [], mcp: [] } }))
  write(path.join(h, '.claude-toolkit', 'defaults.json'), JSON.stringify({ plugins: ['keepme'], skills: [], mcp: ['m'] }))
  assert.match(run(h, ['presets']).text, /Dry run/)
  assert.ok(!fs.existsSync(path.join(h, '.claude-toolkit', 'config.json')))

  const r = run(h, ['presets', '--apply'])
  assert.match(r.text, /preset "unity" exists, left as is/)
  const presets = JSON.parse(fs.readFileSync(path.join(h, '.claude-toolkit', 'presets.json'), 'utf8'))
  assert.deepEqual(presets.unity.plugins, ['mine'])
  assert.ok(presets['web-next'] && presets.dotnet && presets.research && presets.security && presets['node-backend'])
  assert.ok(!presets.core)
  const defaults = JSON.parse(fs.readFileSync(path.join(h, '.claude-toolkit', 'defaults.json'), 'utf8'))
  assert.ok(defaults.plugins.includes('keepme') && defaults.plugins.includes('superpowers'))
  assert.deepEqual(defaults.mcp, ['m'])
  assert.ok(fs.readdirSync(path.join(h, '.claude-toolkit')).some(f => f.startsWith('presets.json.bak-')))
  assert.equal(JSON.parse(fs.readFileSync(path.join(h, '.claude-toolkit', 'config.json'), 'utf8')).dedupePlugins, true)

  run(h, ['presets', '--apply', '--force'])
  assert.notDeepEqual(JSON.parse(fs.readFileSync(path.join(h, '.claude-toolkit', 'presets.json'), 'utf8')).unity.plugins, ['mine'])
})

test('presets are valid and every skill/plugin name is a plain string', () => {
  const dir = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'presets')
  for (const f of fs.readdirSync(dir)) {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
    for (const k of ['plugins', 'skills', 'mcp']) assert.ok(j[k].every(x => typeof x === 'string' && x.length), `${f}.${k}`)
    assert.equal(new Set(j.skills).size, j.skills.length, `${f} repeats a skill`)
  }
})

test('routing block is added once and replaced in place, keeping the rest of CLAUDE.md', () => {
  const h = home()
  const target = path.join(h, '.claude', 'CLAUDE.md')
  write(target, '# Mine\n\nKeep this.\n')
  run(h, ['routing', '--apply'])
  run(h, ['routing', '--apply'])
  const text = fs.readFileSync(target, 'utf8')
  assert.equal(text.split('tool-config:routing:start').length - 1, 1)
  assert.ok(text.startsWith('# Mine\n\nKeep this.'))
  assert.match(text, /superpowers:brainstorming/)
  assert.ok(withRoutingBlock('a\n<!-- tool-config:routing:start -->\nold\n<!-- tool-config:routing:end -->\nb', 'new').includes('new'))
  assert.ok(!withRoutingBlock('a\n<!-- tool-config:routing:start -->\nold\n<!-- tool-config:routing:end -->\nb', 'new').includes('old'))
})

test('pure helpers', () => {
  assert.deepEqual(planSkills(['docx', 'gws-a', 'csharp-docs', 'fetch', 'zzz']).moves, [{ name: 'gws-a', to: 'archive' }, { name: 'csharp-docs', to: 'library' }])
  assert.deepEqual(mergeChoice({ plugins: ['a'] }, { plugins: ['a', 'b'], mcp: ['x'] }), { plugins: ['a', 'b'], skills: [], mcp: ['x'] })
  assert.deepEqual(Object.keys(duplicateGroups(['a@inline', 'a@x', 'b@y'])), ['a'])
  assert.deepEqual(diagnose({ installed: ['a@m'], marketplaces: ['m', 'n'], cache: ['m', 'temp_git_1', 'z'], data: ['a-m', 'q'] }).orphanData, ['q'])
})

test('unknown command exits 1, help exits 0', () => {
  assert.equal(main(['nope'], () => {}), 1)
  assert.equal(main(['help'], () => {}), 0)
})
