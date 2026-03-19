# opencode-checkpoint

opencode 에이전트 응답 완료(`session.idle`)마다 작업 브랜치를 건드리지 않고 `opencode/checkpoints` 별도 브랜치에 스냅샷을 저장하는 플러그인입니다.

## 동작 방식

- **자동 저장**: 에이전트 응답이 완료될 때마다(`session.idle`) 현재 워킹트리 상태를 `opencode/checkpoints` 브랜치에 커밋으로 저장
- **브랜치 보호**: 작업 브랜치의 index/HEAD는 전혀 건드리지 않음
- **원자적 대기**: tool 실행 전 진행 중인 checkpoint 커밋이 완료될 때까지 대기
- **히스토리 추적**: 사용자 메시지 전송 시점의 SHA를 기록 (최대 50개)

## 설치

플러그인 파일을 프로젝트의 `.opencode/plugins/` 디렉터리에 복사합니다:

```bash
cp opencode-checkpoint.js .opencode/plugins/opencode-checkpoint.js
```

또는 글로벌 설정:

```bash
cp opencode-checkpoint.js ~/.config/opencode/plugins/opencode-checkpoint.js
```

## 사용법

### restore_checkpoint 도구

에이전트에게 다음과 같이 요청합니다:

```
직전 메시지 시점으로 코드를 되돌려줘
```

또는 steps 파라미터로 여러 단계 전으로:

```
3단계 전 시점으로 코드를 되돌려줘
```

### list_checkpoints 도구

저장된 checkpoint 목록 확인:

```
저장된 checkpoint 목록 보여줘
```

## 제공 도구

| 도구 | 설명 |
|------|------|
| `restore_checkpoint` | 지정한 단계 전 사용자 메시지 시점의 코드로 복원 |
| `list_checkpoints` | 저장된 checkpoint 목록 조회 (최근 10개) |

## 기술 세부사항

checkpoint 저장 시 `git commit-tree`를 직접 사용하므로 작업 브랜치에는 영향이 없습니다. 복원 후 변경사항은 `git diff`로 확인할 수 있으며, `git log`는 오염되지 않습니다.
