# Work Lineage 제품 스펙

모든 문서는 **제안(리뷰 전)**이다. 설계 이유는 [배경 문서](../background.md), 화면 흐름은 [스토리보드](../storyboard.html)에 있다.

## 헌법

- [미션](mission.md) — 누구의 어떤 문제를 풀고 무엇은 하지 않는가
- [기술 스택](tech-stack.md) — 정한 것과 아직 정하지 않은 것
- [로드맵](roadmap.md) — 어떤 단계로 만들어 갈 것인가

## 기능

| ID | 기능 | 한 줄 설명 |
| --- | --- | --- |
| `01-work-streams` | [작업 줄기](features/01-work-streams/spec.md) | 원래 목표, 조건·금지사항, 계획된 단계 순서를 한 단위로 잡는다 |
| `02-sources` | [기록 수집](features/02-sources/spec.md) | 세션 기록·PR을 읽어 오고, 세션 밖 작업을 메모로 남긴다 |
| `03-lineage` | [계보 트리](features/03-lineage/spec.md) | 하위 작업이 생긴 이유와 함께 줄기를 트리로 보여준다 |
| `04-pr-context` | [PR 맥락 카드](features/04-pr-context/spec.md) | PR마다 목표·이유·결정·범위를 카드 한 장으로 보여준다 |
| `05-drift-check` | [drift 경고](features/05-drift-check/spec.md) | 조건·금지사항과 어긋난 변경을 근거와 함께 먼저 알린다 |
| `06-review-focus` | [볼 곳만 리뷰](features/06-review-focus/spec.md) | diff를 위험도로 나눠 직접 볼 곳을 줄인다 |
| `07-direction-check` | [방향 점검](features/07-direction-check/spec.md) | 가지가 원래 목표보다 커지면 계속·분리·보류를 묻는다 |
| `08-meeting-digest` | [회의 요약](features/08-meeting-digest/spec.md) | 줄기별 결과·결정·설계 문서를 회의 자료로 모은다 |
| `09-design-briefing` | [설계 브리핑](features/09-design-briefing/spec.md) | part·PR의 설계를 짧고 높은 수준의 설명과 그림으로 보여준다 |
| `10-understanding-check` | [이해 확인](features/10-understanding-check/spec.md) | 머지 전에 예상 질문에 답해 보고, 막힌 질문을 다음 part로 이어 붙인다 |
