# Work Lineage

AI 에이전트로 여러 작업을 병렬로 돌리는 개발자가, 쏟아지는 PR마다 **"뭐 하다 나온 PR이고 맞는 방향인가"**를
PR을 열자마자 알 수 있게 하는 리뷰 보조 서비스의 제안이다.

> 상태: **제안(리뷰 전)**. 제품 코드는 없고, Phase 1 가정을 확인하는 검증 스크립트만 있다. 이 저장소의 모든 문서는 합의된 요구사항이 아니라 검토용 초안이다.

## 먼저 읽을 것

1. [배경과 설계 이유](docs/background.md) — 어떤 문제에서 출발했고, 왜 이런 모양이 됐는지, 무엇을 버렸는지
2. [스토리보드](docs/storyboard.html) — 하루 흐름으로 본 화면과 "내가 하는 일 / 자동" 구분. 브라우저로 연다
3. [제품 스펙](docs/specs/README.md) — 미션·기술 스택·로드맵과 기능별 동작 규칙·완성 기준
4. [사용자가 답할 질문](docs/open-questions.md) — 정해야 할 것과 기본값으로 정해 둔 것

## 한 줄 구조

원래 목표 하나를 **작업 줄기**로 잡고, 작업 중 막혀서 생긴 하위 작업·세션·PR을 "왜 생겼는지"와 함께 계보로 묶는다.
PR마다 이 계보와 결정 기록으로 맥락 카드를 만들고, 사람이 정한 조건·금지사항과 어긋나는 변경을 먼저 보여준다.
처음부터 순서가 있는 작업(part 1 → part 2, 수정 → 배포)은 단계로 보여주고, 큰 part는 짧은 설계 브리핑과
예상 질문으로 이해한 뒤 넘어가게 한다. 앞 part의 결정과 막힌 질문은 다음 part PR에 따라간다.

## 검토 방법

```sh
git clone https://github.com/paryoja/work-lineage.git
open work-lineage/docs/storyboard.html   # macOS. 다른 OS는 브라우저로 직접 연다
```

검토하면서 정할 것과 기본값으로 정해 둔 것은 [사용자가 답할 질문](docs/open-questions.md)에 모아 두었다.

## Phase 1 검증 스크립트

개인 Copilot 세션 기록 사본에서 작업 줄기(목표·조건·금지사항·계획된 단계)와 계보 트리(부모·자식 관계, 가지 이유·종류)를 뽑아 보는 로컬 스크립트다. 외부 모델을 부르지 않고 명시적 기록과 키워드 규칙만 쓴다. 결과와 한계는 [작업 줄기 검증 기록](docs/specs/features/01-work-streams/validation.md), [계보 트리 검증 기록](docs/specs/features/03-lineage/validation.md)에 있다.

Node.js 23.6 이상이 필요하다(TypeScript를 빌드 없이 실행).

```sh
npm install
npm test && npm run typecheck
npm run extract -- --input local-data/sample --json local-data/report.json
```

### 입력 준비

`~/.copilot` 아래 원본은 읽지 않는다(지정하면 거부). 저장소 안 `local-data/`(커밋 제외)에 사본을 만든다.

```text
local-data/sample/
  <세션 ID>/events.jsonl   # 세션 기록 사본. 첫 줄이 data.sessionId가 있는 session.start여야 한다
  relations.json           # 선택. {"relations": [{"parent": "<ID>", "child": "<ID>", "parentEventId": "<이벤트 ID>"}]}
```

세션 기록에는 부모 세션 필드가 없어서, 하위 세션 관계는 `relations.json`이나 부모 세션의 `create_session` 결과에 자식 세션 ID가 있을 때만 잡힌다.

### 출력 읽는 법

- `줄기`: 자식이 있는 부모 없는 세션. `▸`는 계획된 단계, `∥`는 병렬 단계, `└─⑂`는 작업 중 생긴 가지다.
- `(초안)`은 규칙으로 뽑은 값, `(미확인)`은 근거가 없거나 애매해서 비워 둔 값이다. `@세션:파일#L줄 메시지 N행`이 근거 위치다.
- `연결되지 않은 세션`: 부모를 기록으로 알 수 없는 세션. 추정해서 붙이지 않는다.
- `기록 문제`: 지원하지 않는 형식·깨진 줄·파일 누락. 하나라도 있으면 종료 코드 1이다.
- `--json` 출력에는 원문 일부가 들어가므로 `local-data/` 밖에 두거나 커밋하지 않는다.
