# opencode-checkpoint

An [opencode](https://opencode.ai) plugin that automatically snapshots your working tree after every agent response — without touching your working branch. Roll back to any prior user-message state in seconds.

## Features

- **Auto-snapshot** — saves the full working-tree state to a separate `opencode/checkpoints` branch on every `session.idle` event
- **Non-destructive** — never modifies your working branch's index or HEAD; uses `git commit-tree` directly
- **Atomic writes** — tool execution waits for any in-progress checkpoint commit before proceeding
- **History tracking** — records the checkpoint SHA at the time of each user message (up to 50 entries)
- **Restore tool** — `restore_checkpoint` lets the agent roll back N steps, leaving changes as an unstaged diff
- **List tool** — `list_checkpoints` shows the 10 most recent checkpoints with timestamps

## Installation

### Project-level

```bash
mkdir -p .opencode/plugin
cp opencode-checkpoint.js .opencode/plugin/opencode-checkpoint.js
```

### Global

```bash
mkdir -p ~/.config/opencode/plugin
cp opencode-checkpoint.js ~/.config/opencode/plugin/opencode-checkpoint.js
```

Restart opencode to activate the plugin.

## Usage

### Restore a checkpoint

Ask the agent in natural language:

```
Roll back to the state before your last change.
```

Or go back multiple steps:

```
Revert to 3 steps ago.
```

### List saved checkpoints

```
Show me the saved checkpoints.
```

### Available tools

| Tool | Description |
|------|-------------|
| `restore_checkpoint` | Restore the working tree to the state at a prior user message. Accepts an optional `steps` parameter (default `1`). |
| `list_checkpoints` | List the 10 most recent saved checkpoints with timestamps and short SHAs. |

## How It Works

On every `session.idle` event the plugin:

1. Stages all changes with `git add -A`
2. Writes a tree object with `git write-tree`
3. Creates a commit object with `git commit-tree` (no branch switch required)
4. Updates `refs/heads/opencode/checkpoints` to the new commit
5. Resets the index back to HEAD — leaving your working branch completely untouched

Restoring a checkpoint reads the tree from the target commit, applies it to the index and working tree with `git read-tree` + `git checkout-index`, then resets the index back to HEAD so all changes appear as an ordinary unstaged diff.

## License

MIT
