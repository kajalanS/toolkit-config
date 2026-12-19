# Changelog

## v0.17.3 - Unity preset

- The `unity` preset and the Unity project recommendation named a plugin `unity-agent-plugin`; the plugin is called `unity` (from the `unity-agent-plugin` marketplace), so it was silently skipped. Fixed, with a test.
- README: how to choose which copy wins when two marketplaces ship a plugin with the same name.

## v0.17.2 - The side panel draws

- **The panel said "Nothing to show yet".** The pane was opened with the id `tool-config-v2`, but the host asks the plugin to draw the pane named after the plugin (`tool-config`), and the render handler only answered `-v2`. The pane id is now `tool-config`, as in the working project-toolkit this was forked from, and the render handler answers any pane this plugin is asked to draw.
- `/tool-config-doctor` listed this plugin's own marketplace and cache as unused because it hid the plugin's own id. It no longer does.
- `types/index.d.ts` is back, written the way the contract wants (augments `PluginState` on `claude-code`), which removes the state-key type warnings from `claude plugin validate`.
- Tests: the pane the command opens must be one the render handler answers; every tab must draw; the doctor must count this plugin as installed. 27 logic tests in total.

## v0.17.1 - Fixes, duplicate plugins, workflows, doctor, cleanup CLI

### Fixes
- **The plugin could not load.** `register.tsx` had three one-line `if ... else` statements and an unclosed array that were syntax errors.
- Three-state toggle crashed for MCP rows (it looked up `mcps` instead of `mcp`).
- "Save this folder as a preset" called `.flat()` on a Promise.
- `merge()` rejected partial choices and always added empty `presets` and a new `created` timestamp.
- `suggestPreset()` returned two different shapes; callers read `.applied` from the wrong one.
- Project detection: Unity is now checked first, `dart` no longer crashes, `package.json` reads dependencies and devDependencies together, Android/iOS no longer recommend C# skills.
- The old workflow suggester matched substrings, let "research" shadow "review", never ran, and stored plugin-namespaced names where only skill folder names count.
- Toggle toast branch that could never run; `applyNow` reported `unknown` instead of the server name.
- `tsconfig.json` extended a file that does not exist; type declarations now match how the runtime is called.
- Tests imported 12 helpers that were not exported and used the old `project-toolkit` ids.

- `claude plugin validate` errors: `marketplace.json` had no `owner` or `plugins` (so the plugin could not be installed), and `plugin.json` `types` augmented a module other than `claude-code`. The manifests are now valid and `types/index.d.ts` is gone.
- `turn.start` carries `text`, not `prompt`; the workflow hint now reads the right field.
- Five tests in `toolkit.test.ts` passed the harness engine into functions that need a full engine; they now live in `logic.test.ts` with a fake engine.
- Install instructions (`claude plugin install .` cannot work; use the marketplace).

### New
- Duplicate plugin handling and bare-name plugin resolution in presets
- Workflows (Presets tab) and a quiet one-line hint when a message matches one
- `/tool-config-doctor` read-only report
- `presets/` (core, unity, dotnet, web-next, node-backend, research, security)
- `scripts/toolkit.mjs` cleanup CLI (audit, presets, skills, restore, prune, routing)
- `routing/CLAUDE.routing.md`, `docs/cleanup-guide.md`
- `hooks/logic.test.ts` (24 tests, runs in the plugin harness) and `scripts/toolkit.test.mjs` (11 tests)

## v0.16.0 - Enhanced Tool Config

### New Features
- **Preset Management UI** - Save current folder as preset directly from the Presets tab
- **Metadata Support** - Choices can include `created`, `lastModified`, and `description` metadata fields
- **Improved MCP Cost Display** - Accurate cost estimation for on-demand MCP servers

### Improvements
- **Better Error Messages** - Clearer feedback when sync operations fail
- **Robust Error Handling** - Graceful handling of JSON parse errors and file system issues
- **Windows Command Safety** - Validates paths don't contain special characters that could cause command injection
- **Code Organization** - Better separation of concerns with explicit typing
- **AI-Powered Recommendations** - Automatic tool suggestions based on project type and workflow

### Bug Fixes
- Fixed preset save button not working properly
- Improved handling of duplicate skill entries in choices
- Better handling of empty project.json entries

### API Changes
- `savePreset()` now takes an optional `name` parameter
- `merge()` now preserves metadata fields
- `asChoice()` is now exported for external use

### Testing
- Added tests for metadata merging
- Added tests for three-state toggle transitions
- Added tests for unsafe path handling in commands

## v0.15.3 - Original Implementation

Initial release with core functionality:
- Three-state toggle system (off/on here/all projects)
- Token cost estimation
- Preset support
- MCP server governance
- Skill prompt override for disabled skills
- Worktree support
- Spare folder detection