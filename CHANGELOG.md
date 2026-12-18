# Changelog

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