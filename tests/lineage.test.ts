import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadInput } from '../scripts/lib/load.ts';
import { buildLineage } from '../scripts/lib/lineage.ts';

type Ev = { type: string; data: Record<string, unknown> };

const start = (sessionId: string): Ev => ({ type: 'session.start', data: { sessionId } });
const user = (content: string): Ev => ({ type: 'user.message', data: { content } });
const assistant = (content: string): Ev => ({ type: 'assistant.message', data: { content } });
const spawn = (callId: string, args: Record<string, unknown>, result: string): Ev[] => [
  { type: 'tool.execution_start', data: { toolCallId: callId, toolName: 'create_session', arguments: args } },
  { type: 'tool.execution_complete', data: { toolCallId: callId, success: true, result: { content: result } } },
];

function fixture(sessions: Record<string, Array<Ev | string>>, relations?: unknown): string {
  const root = mkdtempSync(join(tmpdir(), 'lineage-'));
  for (const [id, events] of Object.entries(sessions)) {
    mkdirSync(join(root, id));
    const lines = events.map((e, i) => (typeof e === 'string' ? e : JSON.stringify({ ...e, id: `${id}-e${i}` })));
    writeFileSync(join(root, id, 'events.jsonl'), `${lines.join('\n')}\n`);
  }
  if (relations !== undefined) writeFileSync(join(root, 'relations.json'), JSON.stringify(relations));
  return root;
}

const run = (root: string) => buildLineage(loadInput(root));

test('first request yields goal, conditions and prohibitions with evidence', () => {
  const report = run(
    fixture({
      'sess-a': [
        start('sess-a'),
        user('## 목표\n\n로그인 페이지에 SSO를 붙인다.\n\n## 조건\n\n- 기존 비밀번호 로그인은 유지해야 한다\n- 운영 DB 스키마는 바꾸지 않는다'),
      ],
    }),
  );
  const request = report.sessions[0].request;
  assert.equal(request.goal.value, '로그인 페이지에 SSO를 붙인다.');
  assert.equal(request.goal.status, '초안');
  assert.equal(request.goal.evidence[0].line, 2);
  assert.equal(request.goal.evidence[0].messageLine, 3);
  assert.deepEqual(
    request.constraints.map((c) => [c.kind, c.text]),
    [
      ['조건', '기존 비밀번호 로그인은 유지해야 한다'],
      ['금지사항', '운영 DB 스키마는 바꾸지 않는다'],
    ],
  );
});

test('arrow chains are sequential and deploy steps stay unconfirmed', () => {
  const report = run(fixture({ s: [start('s'), user('서비스 A 수정 → 서비스 B 수정 → A 배포')] }));
  const steps = report.sessions[0].request.steps;
  assert.deepEqual(steps.map((s) => s.title), ['서비스 A 수정', '서비스 B 수정', 'A 배포']);
  assert.deepEqual(steps[2].dependsOn, [steps[1].id]);
  assert.equal(steps[2].kind, '배포');
  assert.equal(steps[2].completion, '확인 안 됨');
});

test('numbered plan only depends on the previous step when stated; parallel lists have no deps', () => {
  const report = run(
    fixture({
      s: [
        start('s'),
        user('작업 요청\n\n## 계획\n\n1. part 1 API PR\n2. part 1 머지 후 part 2 UI PR\n3. 문서 정리\n\n병렬로 진행:\n\n- 로그 정리\n- 대시보드 수정'),
      ],
    }),
  );
  const steps = report.sessions[0].request.steps;
  assert.deepEqual(steps.map((s) => s.dependency), ['없음', '앞 단계 완료 후', '순서만 있음(의존 미확인)', '병렬', '병렬']);
  assert.equal(steps[0].part, 1);
  assert.equal(steps[0].kind, 'PR');
  assert.deepEqual(steps[1].dependsOn, [steps[0].id]);
  assert.deepEqual(steps[3].dependsOn, []);
});

test('create_session result links child under parent with reason and kind draft', () => {
  const report = run(
    fixture({
      parent: [
        start('parent'),
        user('## 목표\n\nAirflow에 SSO 붙이기'),
        assistant('토큰 발급 권한이 없어서 막혔다. 먼저 GitHub App을 만들어야 한다.'),
        ...spawn('c1', { name: 'GitHub App 생성' }, 'created session child-1'),
      ],
      'child-1': [start('child-1'), user('GitHub App을 만들고 권한을 설정해줘')],
    }),
  );
  assert.deepEqual(report.roots, ['parent']);
  assert.equal(report.branches.length, 1);
  const branch = report.branches[0];
  assert.equal(branch.child, 'child-1');
  assert.equal(branch.source, 'create_session 결과');
  assert.equal(branch.reason.value, '토큰 발급 권한이 없어서 막혔다.');
  assert.equal(branch.reason.evidence[0].line, 3);
  assert.equal(branch.kind.value, '선행 필수');
  assert.equal(branch.kind.status, '초안');
});

test('relations.json links sessions; ambiguous reasons stay 미확인', () => {
  const report = run(
    fixture(
      {
        p: [start('p'), user('대시보드 만들기')],
        c: [start('c'), user('차트 색상 맞추기')],
      },
      { relations: [{ parent: 'p', child: 'c' }] },
    ),
  );
  const branch = report.branches[0];
  assert.equal(branch.source, 'relations.json');
  assert.equal(branch.reason.note, '부모 쪽 이유가 없어 자식 첫 요청의 목표로 대신함');
  assert.equal(branch.kind.value, null);
  assert.equal(branch.kind.status, '미확인');
});

test('sessions are never attached by time; missing parents become unlinked', () => {
  const report = run(
    fixture(
      {
        a: [start('a'), user('작업 A')],
        b: [start('b'), user('작업 B')],
        orphan: [start('orphan'), user('작업 C')],
      },
      { relations: [{ parent: 'gone', child: 'orphan' }] },
    ),
  );
  assert.equal(report.branches.length, 0);
  assert.deepEqual(report.roots, []);
  assert.deepEqual(
    report.unlinked.map((u) => u.sessionId).sort(),
    ['a', 'b', 'orphan'],
  );
  assert.match(report.unlinked.find((u) => u.sessionId === 'orphan')!.reason, /부모 세션 기록 없음: gone/);
});

test('spawn whose child is not in the input is reported, not guessed', () => {
  const report = run(
    fixture({
      p: [start('p'), user('목표'), ...spawn('c1', {}, 'created session zzz')],
      other: [start('other'), user('다른 일')],
    }),
  );
  assert.equal(report.branches.length, 0);
  assert.equal(report.unresolvedSpawns.length, 1);
  assert.equal(report.unresolvedSpawns[0].detail, '결과에 입력에 있는 세션 ID가 없음');
});

test('unknown formats and broken lines are reported as issues', () => {
  const root = fixture({
    weird: [{ type: 'conversation', data: { text: 'hi' } }],
    broken: [start('broken'), 'not json', user('요청')],
  });
  mkdirSync(join(root, 'empty-dir'));
  const report = run(root);
  assert.deepEqual(report.sessions.map((s) => s.sessionId), ['broken']);
  assert.deepEqual(
    report.issues.map((i) => i.kind).sort(),
    ['missing_file', 'parse_error', 'unsupported_format'],
  );
});

test('session without a user request has an unconfirmed goal', () => {
  const report = run(fixture({ s: [start('s'), assistant('hello')] }));
  assert.equal(report.sessions[0].request.goal.status, '미확인');
  assert.equal(report.sessions[0].request.goal.value, null);
});

test('plan pasted with the same heading level as the request still yields steps; request goal comes first', () => {
  const report = run(
    fixture({
      s: [
        start('s'),
        user(
          '## Operator feedback\n\n세션 기록으로 계보가 뽑히는지 확인\n\n## Approved plan\n## 목표\n\n검증 스크립트를 만든다.\n\n## 변경 내용\n\n1. **문서 반영** — 배포 절차는 바꾸지 않는다\n2. **스크립트 추가** — 입력 검사\n\n## 검증\n\n- 순차·병렬 단계를 다룬다\n- 문서를 갱신한다',
        ),
      ],
    }),
  );
  const request = report.sessions[0].request;
  assert.equal(request.goal.value, '세션 기록으로 계보가 뽑히는지 확인');
  assert.deepEqual(request.steps.map((s) => [s.title, s.kind]), [
    ['문서 반영', '미확인'],
    ['스크립트 추가', '미확인'],
  ]);
});
