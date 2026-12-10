/**
 * opencode-checkpoint
 *
 * Saves a snapshot of the current working tree to a separate
 * 'opencode/checkpoints' branch on every session.idle event,
 * without touching the working branch's index or HEAD.
 *
 * Install: copy this file to .opencode/plugin/opencode-checkpoint.js
 */
export const CheckpointPlugin = async ({ client, $ }) => {
  const CHECKPOINT_BRANCH = "opencode/checkpoints"

  // Holds the in-flight checkpoint Promise; null when idle.
  let commitPromise = null

  // Ring buffer of { timestamp: number, sha: string } entries
  // recording the checkpoint SHA at each user message (max 50).
  const history = []

  // ──────────────────────────────────────────────────────────
  // Snapshot the current working tree onto the checkpoint branch.
  // The working branch's index and HEAD are never modified.
  // ──────────────────────────────────────────────────────────
  const saveCheckpoint = async () => {
    try {
      // Stage all current changes (temporary)
      await $`git add -A`

      // Convert the staged index into a tree object
      const treeSha = (await $`git write-tree`.text()).trim()

      // Resolve the previous checkpoint commit as parent (if any)
      let parentSha = null
      try {
        parentSha = (
          await $`git rev-parse refs/heads/${CHECKPOINT_BRANCH}`.text()
        ).trim()
      } catch {
        // Branch doesn't exist yet — this will be the root commit
      }

      // Create a commit object without switching branches
      const timestamp = new Date().toISOString()
      const message = `opencode-checkpoint: ${timestamp}`
      let newSha
      if (parentSha) {
        newSha = (
          await $`git commit-tree ${treeSha} -p ${parentSha} -m ${message}`.text()
        ).trim()
      } else {
        newSha = (
          await $`git commit-tree ${treeSha} -m ${message}`.text()
        ).trim()
      }

      // Advance the checkpoint branch ref (working branch untouched)
      await $`git update-ref refs/heads/${CHECKPOINT_BRANCH} ${newSha}`

      // Restore the index to HEAD so the working branch stays clean
      await $`git reset HEAD`

      return newSha
    } catch (err) {
      // A failed checkpoint must never interrupt the agent's work
      console.error("[opencode-checkpoint] Failed to save checkpoint:", err.message)
      // Attempt to clean up a potentially dirty index
      try { await $`git reset HEAD` } catch {}
      return null
    }
  }

  // ──────────────────────────────────────────────────────────
  // Restore the working tree to a specific checkpoint SHA.
  // Changes are left as an unstaged diff so the user can review them.
  // ──────────────────────────────────────────────────────────
  const restoreCheckpoint = async (sha) => {
    // Extract the tree SHA from the checkpoint commit
    const catFile = (await $`git cat-file -p ${sha}`.text()).trim()
    const treeLine = catFile.split("\n").find((l) => l.startsWith("tree "))
    if (!treeLine) throw new Error("Cannot parse checkpoint tree")
    const treeSha = treeLine.split(" ")[1]

    // Replace the index with the checkpoint tree
    await $`git read-tree ${treeSha}`

    // Restore working-tree files from the new index
    await $`git checkout-index -af`

    // Remove files that were added after the checkpoint (now absent from the tree)
    const deletedFiles = (await $`git ls-files --deleted`.text()).trim()
    if (deletedFiles) {
      for (const file of deletedFiles.split("\n").filter(Boolean)) {
        await $`rm -f ${file}`
      }
    }

    // Reset the index back to HEAD so changes show as an unstaged diff
    await $`git reset HEAD`
  }

  // ──────────────────────────────────────────────────────────
  // Return the SHA currently at the tip of the checkpoint branch.
  // ──────────────────────────────────────────────────────────
  const getCurrentCheckpointSha = async () => {
    try {
      return (
        await $`git rev-parse refs/heads/${CHECKPOINT_BRANCH}`.text()
      ).trim()
    } catch {
      return null
    }
  }

  return {
    // Save a checkpoint whenever the agent finishes a response
    event: async ({ event }) => {
      if (event.type === "session.idle") {
        // Store the Promise so tool.execute.before can await it
        commitPromise = saveCheckpoint().finally(() => {
          commitPromise = null
        })
        await commitPromise
      }
    },

    // Block tool execution until any in-flight checkpoint commit finishes
    "tool.execute.before": async () => {
      if (commitPromise) {
        await commitPromise
      }
    },

    // Record the current checkpoint SHA whenever the user sends a message
    "message.updated": async ({ event }) => {
      if (event?.role === "user") {
        const sha = await getCurrentCheckpointSha()
        if (sha) {
          history.push({ timestamp: Date.now(), sha })
          if (history.length > 50) history.shift()
        }
      }
    },

    // Custom tools exposed to the agent
    tool: {
      restore_checkpoint: {
        description:
          "Restore the working tree to the state it was in at a prior user message. " +
          "Does not pollute git log — changes appear as an unstaged diff.",
        parameters: {
          type: "object",
          properties: {
            steps: {
              type: "number",
              description:
                "How many user messages to go back (default 1 = just before the last agent response).",
              default: 1,
            },
          },
        },
        execute: async ({ steps = 1 }) => {
          if (history.length === 0) {
            return (
              "No checkpoints saved yet. " +
              "The agent may not have made any changes, or the session just started."
            )
          }

          const targetIdx = Math.max(0, history.length - 1 - steps)
          const { sha, timestamp } = history[targetIdx]

          try {
            await restoreCheckpoint(sha)
            const timeStr = new Date(timestamp).toLocaleTimeString()
            return (
              `Restored to the state at ${timeStr} (${sha.slice(0, 7)}).\n` +
              `Run \`git diff\` to review the changes.`
            )
          } catch (err) {
            return `Restore failed: ${err.message}`
          }
        },
      },

      list_checkpoints: {
        description: "List the 10 most recently saved checkpoints.",
        parameters: { type: "object", properties: {} },
        execute: async () => {
          if (history.length === 0) return "No checkpoints saved yet."

          return history
            .slice(-10)
            .reverse()
            .map(
              ({ sha, timestamp }, i) =>
                `${i === 0 ? ">" : " "} [${i}] ${new Date(timestamp).toLocaleTimeString()} — ${sha.slice(0, 7)}`
            )
            .join("\n")
        },
      },
    },
  }
}
