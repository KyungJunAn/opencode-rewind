/**
 * opencode-checkpoint
 *
 * 에이전트 응답 완료(session.idle)마다 작업 브랜치를 건드리지 않고
 * 'opencode/checkpoints' 별도 브랜치에 스냅샷을 저장합니다.
 * /undo 커맨드 또는 restore_checkpoint 도구로 원복합니다.
 *
 * 설치: .opencode/plugins/opencode-checkpoint.js 에 저장
 */
export const CheckpointPlugin = async ({ client, $ }) => {
  const CHECKPOINT_BRANCH = "opencode/checkpoints"
  // 커밋 진행 중임을 나타내는 Promise. null이면 완료 상태.
  let commitPromise = null
  // 사용자 메시지 전송 시각 → 그 직전 checkpoint SHA 매핑
  // { timestamp: number, sha: string }[]
  const history = []
  // ─────────────────────────────────────────────
  // 별도 브랜치에 현재 워킹트리 스냅샷 저장
  // 워킹 브랜치의 index/HEAD는 전혀 건드리지 않음
  // ─────────────────────────────────────────────
  const saveCheckpoint = async () => {
    try {
      // 1. 현재 변경사항 포함 전체를 stage (임시)
      await $`git add -A`
      // 2. 현재 index를 tree 오브젝트로 변환
      const treeSha = (await $`git write-tree`.text()).trim()
      // 3. 이전 checkpoint를 parent로 사용 (없으면 root commit)
      let parentSha = null
      try {
        parentSha = (
          await $`git rev-parse refs/heads/${CHECKPOINT_BRANCH}`.text()
        ).trim()
      } catch {
        // 브랜치가 아직 없음 → root commit으로 생성
      }
      // 4. commit 오브젝트 생성 (브랜치 전환 없음)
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
      // 5. checkpoint 브랜치 ref 업데이트 (워킹 브랜치 무변경)
      await $`git update-ref refs/heads/${CHECKPOINT_BRANCH} ${newSha}`
      // 6. index를 HEAD로 복원 (stage 상태 원복)
      await $`git reset HEAD`
      return newSha
    } catch (err) {
      // checkpoint 실패해도 작업은 계속되어야 함
      console.error("[checkpoint] Failed to save checkpoint:", err.message)
      // index가 오염됐을 수 있으니 복원 시도
      try { await $`git reset HEAD` } catch {}
      return null
    }
  }
  // ─────────────────────────────────────────────
  // 특정 checkpoint SHA의 워킹트리 복원
  // ─────────────────────────────────────────────
  const restoreCheckpoint = async (sha) => {
    // 1. commit에서 tree SHA 추출
    const catFile = (await $`git cat-file -p ${sha}`.text()).trim()
    const treeLine = catFile.split("\n").find((l) => l.startsWith("tree "))
    if (!treeLine) throw new Error("Cannot parse checkpoint tree")
    const treeSha = treeLine.split(" ")[1]
    // 2. index를 checkpoint tree로 교체
    await $`git read-tree ${treeSha}`
    // 3. index 기준으로 워킹트리 파일 복원
    await $`git checkout-index -af`
    // 4. checkpoint에는 없지만 현재 워킹트리에 있는 tracked 파일 삭제
    //    (checkpoint 이후 에이전트가 새로 만든 파일들)
    const deletedFiles = (await $`git ls-files --deleted`.text()).trim()
    if (deletedFiles) {
      for (const file of deletedFiles.split("\n").filter(Boolean)) {
        await $`rm -f ${file}`
      }
    }
    // 5. index를 HEAD로 복원 → 변경사항이 unstaged diff로 보임
    await $`git reset HEAD`
  }
  // ─────────────────────────────────────────────
  // 현재 checkpoint SHA 조회
  // ─────────────────────────────────────────────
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
    // ── 에이전트 응답 완료 시 checkpoint 저장 ──────────────────
    event: async ({ event }) => {
      if (event.type === "session.idle") {
        // Promise를 저장해두면 다음 tool.execute.before에서 await 가능
        commitPromise = saveCheckpoint().finally(() => {
          commitPromise = null
        })
        await commitPromise
      }
    },
    // ── tool 실행 전, checkpoint 커밋이 끝날 때까지 대기 ──────
    // 사용자가 빠르게 다음 메시지를 보내도 tool 실행은 커밋 후 진행됨
    "tool.execute.before": async () => {
      if (commitPromise) {
        await commitPromise
      }
    },
    // ── 사용자 메시지 전송 시각 기록 ──────────────────────────
    // "이 메시지를 보낼 때 코드 상태"를 나중에 복원할 수 있도록
    "message.updated": async ({ event }) => {
      if (event?.role === "user") {
        const sha = await getCurrentCheckpointSha()
        if (sha) {
          history.push({ timestamp: Date.now(), sha })
          // 최대 50개만 보관
          if (history.length > 50) history.shift()
        }
      }
    },
    // ── 커스텀 도구: /undo ─────────────────────────────────────
    tool: {
      restore_checkpoint: {
        description:
          "직전 사용자 메시지 시점의 코드로 되돌립니다. " +
          "/undo 와 동일한 동작. git log는 오염되지 않습니다.",
        parameters: {
          type: "object",
          properties: {
            steps: {
              type: "number",
              description:
                "몇 단계 전으로 돌아갈지 (기본 1 = 바로 직전 메시지 시점)",
              default: 1,
            },
          },
        },
        execute: async ({ steps = 1 }) => {
          if (history.length === 0) {
            return "저장된 checkpoint가 없습니다. 에이전트가 아직 변경을 하지 않았거나 세션이 막 시작되었습니다."
          }
          // steps 단계 전 항목 선택
          const targetIdx = Math.max(0, history.length - 1 - steps)
          const { sha, timestamp } = history[targetIdx]
          try {
            await restoreCheckpoint(sha)
            const timeStr = new Date(timestamp).toLocaleTimeString()
            return (
              `✅ ${timeStr} 시점(${sha.slice(0, 7)})으로 코드를 복원했습니다.\n` +
              `변경사항은 git diff로 확인할 수 있습니다.`
            )
          } catch (err) {
            return `❌ 복원 실패: ${err.message}`
          }
        },
      },
      list_checkpoints: {
        description: "저장된 checkpoint 목록을 보여줍니다.",
        parameters: { type: "object", properties: {} },
        execute: async () => {
          if (history.length === 0) return "저장된 checkpoint가 없습니다."
          return history
            .slice(-10)
            .reverse()
            .map(
              ({ sha, timestamp }, i) =>
                `${i === 0 ? "👉 " : "   "}[${i}] ${new Date(timestamp).toLocaleTimeString()} — ${sha.slice(0, 7)}`
            )
            .join("\n")
        },
      },
    },
  }
}
