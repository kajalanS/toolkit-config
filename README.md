# Tool Config - Claude Code Plugin

Enhanced project-specific tool selection for plugins, skills, and MCP servers with improved UX and token cost estimation.

## Features

### Three-State System
Items can be in one of three states:
- ○ **off** - Not enabled
- ◉ **on here** - Enabled only for this project
- ◆ **all projects** - Enabled in every project (default for new items)

### Token Cost Estimation
The toolkit displays token cost estimates for each skill/MCP server:
- Based on "name: description" lines in skill documentation
- ~4 characters = 1 token
- On-demand servers only show cost when connected

### Presets
Save and load configurations as presets:
- Stored in `~/.claude-toolkit/presets.json`
- Includes plugins, skills, and MCP server selections

### Duplicate plugin handling (v0.17)
If the same plugin is installed from two marketplaces (for example `superpowers@claude-plugins-official` and `superpowers@inline`), only the best copy is offered and the others are forced off in every configured project. The official marketplace wins, then other named ones, then `inline`. Change the order or turn this off in `~/.claude-toolkit/config.json`:
```json
{ "preferMarketplaces": ["claude-plugins-official"], "dedupePlugins": true, "workflowHints": true }
```
Two different plugins can share a name (for example `unity@claude-plugins-official` and `unity@unity-agent-plugin`). The doctor and the duplicate handling cannot tell, so check before you uninstall, and put the marketplace you want first in `preferMarketplaces`.

Presets may list plugins by bare name (`"superpowers"`); they are resolved to the installed copy when used, so one preset file works on every machine.

### Workflows (v0.17)
Presets tab > Workflows adds the plugins a kind of task needs (brainstorming, implementation, research, review, debug). When a message clearly belongs to one and its plugins are off here, a one-line hint appears. Plugins only load in a new chat, so keep the ones you always want (for example `superpowers`) in the `core` defaults and the hint stays quiet.

### Doctor (v0.17)
`/tool-config-doctor` is a read-only report: duplicate plugins, stale `cache/temp_git_*` clones, marketplaces with no installed plugin, cache and data folders nothing owns, and skill bundles by prefix (`gws-*`, `recipe-*`) with their token cost.

## Cleanup CLI

Zero dependencies, Node 18+. Everything is a dry run until you add `--apply`.

```
node scripts/toolkit.mjs audit             # what is wrong, changes nothing
node scripts/toolkit.mjs presets --apply   # install presets/ and the always-on core set
node scripts/toolkit.mjs skills  --apply   # park unused skill bundles (nothing is deleted)
node scripts/toolkit.mjs restore --apply   # undo the last skills run
node scripts/toolkit.mjs prune   --apply   # remove stale cache/temp_git_* (close Claude Code first)
node scripts/toolkit.mjs routing --apply   # add the skill-routing block to ~/.claude/CLAUDE.md
node scripts/toolkit.mjs all     --apply   # presets, skills, prune, routing
```

`skills` sends `gws-*`, `recipe-*`, `persona-*` and a few niche skills to `~/.claude/skills-archive`, and moves stack skills (C#, Node, Next, Prisma, Unity) to `~/.claude-toolkit/skills-library`, which is where `/tool-config` links them per project. Override the lists in `~/.claude-toolkit/skills-plan.json` (keys: `keep`, `archivePrefixes`, `archiveNames`, `libraryPrefixes`, `libraryNames`).

Shipped presets (`presets/`): `core` (always on), `unity`, `dotnet`, `web-next`, `node-backend`, `research`, `security`. Edit them to match your setup before installing.

See [docs/cleanup-guide.md](docs/cleanup-guide.md) for what is safe to delete in `~/.claude/plugins`.

## File Outputs

When applied, this plugin writes:
- `.claude/settings.local.json` - Local settings (plugins on/off, global skills muted)
- `.mcp.json` - Project's MCP server configuration
- `.claude/skills/` - Symbolic links to library skills

## Usage

```
/tool-config
```
Open the tool config panel to configure project settings.

## Keyboard Shortcuts

- **0** - Switch to Presets tab
- **1** - Switch to Plugins tab
- **2** - Switch to Skills tab
- **3** - Switch to MCP tab
- **A** - Show All items
- **O** - Show On items only
- **F** - Show Off items only

## Installation

Plugins install from a marketplace, and this repo is one (`.claude-plugin/marketplace.json`).

From GitHub, inside Claude Code:
```
/plugin marketplace add kajalanS/toolkit-config
/plugin install tool-config@toolkit-config
```

From a local clone (for example while developing):
```
claude plugin marketplace add C:\path\to\toolkit-config
claude plugin install tool-config@toolkit-config
```
`claude plugin install .` does not work: it looks the name up in your configured marketplaces and finds nothing.

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** (a GitHub `owner/repo` or a local folder path), then **Add plugin** and pick `tool-config`.

After updating the files, run `/reload-plugins`. If the panel still says "Nothing to show yet", the old copy is cached: remove the plugin and the marketplace, add them again, and start a new chat.

## Development

```bash
claude plugin validate .         # checks both manifests and type-checks the hooks against the real contract
claude plugin test .             # runs hooks/*.test.ts in the plugin harness
node scripts/toolkit.test.mjs    # tests for the cleanup CLI (plain Node)
npm test                         # the two test commands above
npm run typecheck                # rough local check only; `validate` is the real one
```

Hook code may import only relative files and `claude-code`, so test tooling such as vitest cannot live in `hooks/`.

## Architecture

The toolkit tracks choices in `~/.claude-toolkit/projects.json`. Each project gets its own entry keyed by normalized path. Choices are merged with defaults from `defaults.json` at `~/.claude-toolkit/`.

When items are enabled:
- Library skills are linked via Windows junctions (changes propagate)
- Library MCP servers are added to `.mcp.json`
- Global skills not chosen are hidden via `skill.prompt` hook
- MCP tools for disabled servers are blocked via `tool.offer` hook
- MCP connections for disabled servers are rejected via `mcp.connect` hook

## Version History

- **v0.17.3**: Unity preset names the right plugin
- **v0.17.2**: the side panel draws (pane id now matches the plugin name)
- **v0.17.1**: fixes (plugin did not load), duplicate-plugin handling, workflows, doctor, presets, cleanup CLI
- **v0.16.0**: AI suggestions, preset rename, improved error handling, enhanced UX
- **v0.15.3**: Original implementation with three-state toggle

## License

MIT