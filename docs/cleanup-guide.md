# What is safe to delete in `~/.claude`

Run `node scripts/toolkit.mjs audit` (or `/tool-config-doctor` inside Claude Code) first. Both only report.

## `plugins/`

| Folder | What it is | Safe to remove? |
|---|---|---|
| `marketplaces/<name>` | Cloned plugin catalogs | Yes, if no installed plugin comes from it. Use `/plugin marketplace remove <name>`, not Explorer. |
| `cache/<marketplace>/<plugin>/<version>` | Installed copies of plugins | Do not delete by hand. Use `/plugin uninstall`. |
| `cache/temp_git_*` | Clones left behind by an interrupted install | Yes, with Claude Code closed: `node scripts/toolkit.mjs prune --apply`. |
| `data/<plugin>-<marketplace>` | Per-plugin state | Only when no installed plugin owns it, and back it up first. Some plugins (memory plugins especially) keep their database here. |

## Duplicates

`data/superpowers-claude-plugins-official` next to `data/superpowers-inline` means the plugin is registered twice. Both copies load their skills and hooks.

1. `/plugin` and uninstall the copy you do not want (the doctor names it).
2. Restart Claude Code.
3. Run the audit again. The leftover `data` folder will then show as "no installed owner"; back it up, then delete it.

Until you uninstall, `/tool-config` already keeps the extra copy off in every configured project.

## `skills/`

`node scripts/toolkit.mjs skills --apply` moves skills, it never deletes them. `restore --apply` puts them back. Skills that are shortcuts (the arrow icon in Explorer) move as shortcuts; the folder they point to is not touched.
