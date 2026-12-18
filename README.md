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

Install from GitHub:
```
/plugin install tool-config --marketplace kajalanS/toolkit-config
```

Or manually by cloning the repo and running:
```
claude plugin install ./path/to/tool-config
```

## Development

```bash
# Validate the plugin
claude plugin validate .

# Run tests
claude plugin test .
```

## Architecture

The toolkit tracks choices in `~/.claude-toolkit/projects.json`. Each project gets its own entry keyed by normalized path. Choices are merged with defaults from `defaults.json` at `~/.claude-toolkit/`.

When items are enabled:
- Library skills are linked via Windows junctions (changes propagate)
- Library MCP servers are added to `.mcp.json`
- Global skills not chosen are hidden via `skill.prompt` hook
- MCP tools for disabled servers are blocked via `tool.offer` hook
- MCP connections for disabled servers are rejected via `mcp.connect` hook

## Version History

- **v0.16.0**: AI suggestions, preset rename, improved error handling, enhanced UX
- **v0.15.3**: Original implementation with three-state toggle

## License

MIT