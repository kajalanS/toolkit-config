# Tool Config Configuration Guide

This document provides structured guidance for configuring Claude Code skills, MCP servers, and plugins for different project types and workflows.

## Table of Contents

1. [Workflow Categories](#workflow-categories)
2. [Project Type Definitions](#project-type-definitions)
3. [AI-Powered Recommendations](#ai-powered-recommendations)
4. [Skill Selection Process](#skill-selection-process)
5. [Configuration Files](#configuration-files)
6. [Example Scenarios](#example-scenarios)

---

## Ready-made presets (v0.17)

`presets/` holds `core`, `unity`, `dotnet`, `web-next`, `node-backend`, `research` and `security`. `core` is installed as the always-on defaults; the rest appear in the Presets tab. Install with `node scripts/toolkit.mjs presets --apply`. Presets can name plugins without a marketplace (`superpowers`).

---

## Workflow Categories

### Planning & Design
Skills used for:
- Idea generation and exploration
- Feature planning and documentation
- Architecture design
- Technical specification writing

| Skill | Purpose |
|-------|---------|
| `superpowers:brainstorming` | Generate ideas and explore concepts |
| `superpowers:writing-plans` | Create structured implementation plans |
| `compound-engineering:ce-ideate` | Ideation and creative problem solving |
| `compound-engineering:ce-plan` | Architecture and technical planning |
| `compound-engineering:ce-spec-flow-analyzer` | Analyze specifications for completeness |

### Development & Implementation
Skills used for:
- Code generation and refactoring
- Bug fixing
- Code review
- Testing

| Skill | Purpose |
|-------|---------|
| `feature-dev:feature-dev` | Plan and implement features |
| `superpowers:test-driven-development` | TDD workflow guidance |
| `superpowers:using-git-worktrees` | Worktree management |
| `compound-engineering:ce-code-review` | Code review persona |
| `compound-engineering:ce-correctness-reviewer` | Logic and correctness review |

### Research & Analysis
Skills used for:
- Codebase exploration
- Information gathering
- Data analysis
- Web research

| Skill | Purpose |
|-------|---------|
| `compound-engineering:ce-web-researcher` | External web research |
| `compound-engineering:ce-repo-research-analyst` | Repository analysis |
| `compound-engineering:ce-git-history-analyzer` | Git history archaeology |
| `superpowers:brainstorming` | Question exploration |

### Security & Quality
Skills used for:
- Security audits
- Code quality reviews
- Performance analysis

| Skill | Purpose |
|-------|---------|
| `claude-security:claude-security` | Security audit |
| `compound-engineering:ce-security-lens-reviewer` | Plan-level security review |
| `compound-engineering:ce-performance-oracle` | Performance bottlenecks |
| `compound-engineering:ce-maintainability-reviewer` | Code quality and structure |

---

## Project Type Definitions

### Web Applications

#### Frontend (React/Next.js/Vue)
**Configuration file:** `frontend-config.json`
```json
{
  "projectType": "frontend",
  "skills": [
    "frontend-design",
    "shadcn",
    "next-best-practices",
    "next-cache-components"
  ],
  "mcp": ["context7"],
  "plugins": [],
  "description": "Modern web frontend application"
}
```

#### Backend (Node.js/Go/Rust/Python)
**Configuration file:** `backend-config.json`
```json
{
  "projectType": "backend",
  "skills": [
    "nodejs-best-practices",
    "nodejs-backend-patterns",
    "prisma-cli"
  ],
  "mcp": ["context7"],
  "plugins": [],
  "description": "Backend API service"
}
```

### Mobile Applications

#### Flutter/Dart
**Configuration file:** `mobile-flutter-config.json`
```json
{
  "projectType": "mobile-flutter",
  "skills": [
    "unity:using-unity",
    "mobile-native"
  ],
  "mcp": [],
  "plugins": [],
  "description": "Flutter mobile application"
}
```

#### React Native
**Configuration file:** `mobile-react-native-config.json`
```json
{
  "projectType": "mobile-react-native",
  "skills": [
    "frontend-design",
    "mobile-native"
  ],
  "mcp": [],
  "plugins": [],
  "description": "React Native mobile application"
}
```

### Game Development

#### Unity
**Configuration file:** `game-unity-config.json`
```json
{
  "projectType": "game-unity",
  "skills": [
    "unity-ui",
    "unity-pipeline",
    "unity-asset-transformer-toolkit"
  ],
  "mcp": [],
  "plugins": [],
  "description": "Unity game project"
}
```

---

## AI-Powered Recommendations

### How It Works

1. **Project Detection** - The toolkit scans project files (pubspec.yaml, package.json, build.gradle, etc.) to identify type
2. **Confidence Scoring** - Detection confidence levels:
   - High (0.8): Strong file evidence
   - Medium (0.6): Some indicators
   - Low (0.3): Generic project
3. **Recommendation Generation** - Maps project type to recommended tools
4. **User Interaction** - Shows recommendations with Apply, Customize, or Cancel options

### Workflow-Based Automation

The system can automatically suggest skills based on your conversation messages:

#### Supported Workflows

| Workflow | Description | Key Skills |
|----------|-------------|------------|
| **Brainstorming** | Creative ideation | `superpowers:brainstorming`, `superpowers:writing-plans` |
| **Implementation** | Feature development | `feature-dev:feature-dev`, `superpowers:test-driven-development` |
| **Research** | Codebase exploration | `ce-web-researcher`, `ce-repo-research-analyst` |
| **Review** | Code quality check | `ce-code-review`, `ce-security-lens-reviewer` |
| **Debug** | Bug fixing | `superpowers:systematic-debugging`, `ce-debug` |

#### Detection Process

1. **Keyword Analysis** - AI analyzes your message for workflow indicators
2. **Confidence Scoring** - Calculates confidence (60-90%) based on keyword matches
3. **Skill Recommendation** - Suggests appropriate skill set
4. **User Confirmation** - Apply or customize before integrating

---

## Skill Selection Process

### Step 1: Identify Project Type

Run the project detection:
```
/tool-config  - Open tool config
0              - Go to Presets tab
🤖 AI Suggest - Get recommendations
```

Or manually identify:
- Check for config files in project root
- Identify primary language/framework
- Determine development focus (web, mobile, game, etc.)

### Step 2: Review Recommendations

The AI will show:
- Detected project type
- Recommended tools with descriptions
- Option to Apply, Customize, or Cancel

### Step 3: Customize Selection

Review each recommended item:
- **Enable** - Add to project configuration
- **Disable** - Remove from configuration
- **Keep default** - Leave as system default

### Step 4: Apply Configuration

Click "Apply" to:
1. Save preset to `~/.claude-toolkit/presets.json`
2. Update project choices in `projects.json`
3. Apply changes to current chat

---

## Configuration Files

### File Locations

| File | Purpose | Location |
|------|---------|----------|
| `presets.json` | Saved configuration presets | `~/.claude-toolkit/presets.json` |
| `projects.json` | Project-specific choices | `~/.claude-toolkit/projects.json` |
| `defaults.json` | Default tool selections | `~/.claude-toolkit/defaults.json` |
| `mcp-library.json` | Available MCP servers | `~/.claude-toolkit/mcp-library.json` |

### Project Output Files

| File | Purpose | Location |
|------|---------|----------|
| `.claude/settings.local.json` | Local settings (plugins, skills) | Project root |
| `.mcp.json` | MCP server configuration | Project root |
| `.claude/skills/` | Symbolic links to library skills | Project `.claude/` folder |

### Configuration Example

**Before** - `project-toolkit-config.json`:
```json
{
  "project": "project-toolkit",
  "type": "documentation",
  "skills": [
    "superpowers:brainstorming",
    "superpowers:writing-plans"
  ],
  "mcp": [],
  "plugins": []
}
```

**After** - Applied configuration:
```json
{
  "tool-config": {
    "plugins": [],
    "skills": ["brainstorming", "writing-plans"],
    "mcp": []
  }
}
```

---

## Example Scenarios

### Scenario 1: Starting a New Flutter App

1. Open project folder in Claude Code
2. Run `/tool-config`
3. AI detects Flutter project
4. Recommends:
   - `explain-code` - for understanding Dart code
   - `search` - for finding Flutter documentation
5. Click "Apply Recommendations"
6. Press "▶ Apply to this chat"

### Scenario 2: Setting Up a Unity Game Project

1. Open Unity project folder
2. Run `/tool-config`
3. Click "🤖 AI Suggest"
4. AI detects Unity project
5. Recommends:
   - `unity-ui` - for UI development
   - `unity-pipeline` - for build pipeline
   - `unity-asset-transformer-toolkit` - for asset management
6. Customize by removing unneeded skills
7. Click "Apply Recommendations"

### Scenario 3: Backend API Development

1. Open project with `package.json` (Express.js)
2. Run `/tool-config`
3. AI detects Node.js project
4. Recommends:
   - `nodejs-best-practices`
   - `nodejs-backend-patterns`
   - `prisma-cli` (if Prisma detected)
5. Review and adjust
6. Save as "Node.js API Template" preset

### Scenario 4: Web Application with Next.js

1. Open Next.js project
2. Run `/tool-config`
3. AI detects Next.js project
4. Recommends:
   - `next-best-practices`
   - `next-cache-components`
   - `frontend-design`
   - `shadcn` (UI component library)
5. Click "Customize" to add/remove items
6. Save as "Next.js App" preset

### Scenario 5: Brainstorming a New Feature (Workflow Auto-Selection)

1. Write message: "Let's brainstorm ideas for a new feature"
2. AI detects **brainstorming** workflow (80% confidence)
3. Suggests skills:
   - `superpowers:brainstorming`
   - `superpowers:writing-plans`
   - `compound-engineering:ce-ideate`
4. Click "Apply Workflow"
5. Skills auto-apply to current session

### Scenario 6: Code Review Session (Workflow Auto-Selection)

1. Write message: "Can you review this code for security issues?"
2. AI detects **review** workflow (85% confidence)
3. Suggests skills:
   - `compound-engineering:ce-code-review`
   - `claude-security:claude-security`
   - `ce-security-lens-reviewer`
4. Click "Apply Workflow"
5. Review skills enabled for the session

---

## Best Practices

### Organization

1. **Name presets descriptively**: Use project names or technology stacks
   - Good: "Next.js E-commerce App", "Flutter Mobile App"
   - Avoid: "preset1", "my-project"

2. **Review before applying**: Always check AI recommendations
   - Some projects may have false positives
   - Remove skills that don't apply

3. **Merge configurations**: Combine multiple relevant skills
   - A React Native app might need both `frontend-design` and `mobile-native`

### Privacy

1. **Review suggestions**: AI may suggest tools you don't use
2. **Local storage**: Presets are stored locally in `~/.claude-toolkit/`
3. **No data sharing**: Project configurations stay on your machine

### Maintenance

1. **Update old presets**: Review periodically as tools evolve
2. **Share team presets**: Export `~/.claude-toolkit/presets.json` for team use
3. **Document custom configurations**: Keep this file updated with your team's standards

---

## Troubleshooting

### Preset Rename Not Working
- Check that you're using v0.16.0+
- Click "(rename)" button next to preset name
- Enter new name and confirm

### AI Detection Incorrect
- The `detectProjectType()` function may need updates
- Add custom detection patterns to `projectRecommendations`
- Create manual preset for edge cases

### Skills Not Applying
- Verify skill names match available skills
- Check that skill has `SKILL.md` in its folder
- Ensure Windows paths don't contain special characters

---

## Development

### Building and Testing

```bash
# Validate the plugin
claude plugin validate .

# Run tests
claude plugin test .
```

### Local Development

1. Initialize the plugin locally:
   ```bash
   claude plugin install ./path/to/tool-config
   ```

2. Make changes and hot-reload will pick them up

3. Test with:
   ```bash
   claude -p ./hooks/register.tsx
   ```

---

*This configuration guide is referenced by CLAUDE.md for consistent skill selection across projects.*