// Builds the lineage tree from explicit parent/child relations only:
// `relations.json` entries, or a `create_session` tool call whose result contains the id of
// another loaded session. Sessions are never attached by timing or similarity.
import type { LoadIssue, LoadResult, RawEvent, SessionRecord } from './load.ts';
import { evidenceOf, extractRequest, firstUserMessage, messageText, type Draft, type Evidence, type RequestExtraction } from './extract.ts';

export type BranchKind = '선행 필수' | '하다 보니 발견' | '별도 개선';

export type Branch = {
  parent: string;
  child: string;
  source: 'relations.json' | 'create_session 결과';
  reason: Draft<string | null>;
  kind: Draft<BranchKind | null>;
  evidence: Evidence[];
};

export type UnresolvedSpawn = { parent: string; evidence: Evidence; detail: string };

export type UnlinkedSession = { sessionId: string; reason: string };

export type SessionSummary = { sessionId: string; file: string; request: RequestExtraction };

export type LineageReport = {
  sessions: SessionSummary[];
  branches: Branch[];
  roots: string[];
  unlinked: UnlinkedSession[];
  unresolvedSpawns: UnresolvedSpawn[];
  issues: LoadIssue[];
};

const SPAWN_TOOL = /(^|[._-])create_session$/;

const KIND_RULES: Array<[BranchKind, RegExp]> = [
  ['선행 필수', /막혀|막혔|막힘|먼저|선행|없으면|안 되면|필요해서|blocked|blocker|prerequisite|requires?\b|before we can/i],
  ['하다 보니 발견', /발견|하다 보니|중에 (보니|찾)|버그|깨져|found|discovered|noticed|while (working|doing)/i],
  ['별도 개선', /별도|따로|나중에|개선|정리|리팩터|cleanup|refactor|improve|separately|follow[- ]?up/i],
];

function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  return value === undefined ? '' : JSON.stringify(value);
}

function firstSentence(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find((l) => l !== '' && !l.startsWith('#')) ?? '';
  return (/^.*?[.!?。](\s|$)/.exec(line)?.[0] ?? line).trim().slice(0, 300);
}

function lastAssistantBefore(session: SessionRecord, event: RawEvent): RawEvent | undefined {
  const index = session.events.indexOf(event);
  for (let i = index - 1; i >= 0; i--) {
    const e = session.events[i];
    if (e.type === 'user.message') return undefined;
    if (e.type === 'assistant.message' && messageText(e).trim() !== '') return e;
  }
  return undefined;
}

type SpawnContext = { texts: Array<{ text: string; evidence: Evidence; label: string }> };

function spawnContext(parent: SessionRecord, spawn: RawEvent | undefined): SpawnContext {
  if (!spawn) return { texts: [] };
  const texts: SpawnContext['texts'] = [];
  const args = spawn.data.arguments;
  if (typeof args === 'object' && args !== null) {
    const a = args as Record<string, unknown>;
    for (const key of ['reason', 'description', 'title', 'name', 'prompt']) {
      if (typeof a[key] === 'string' && a[key] !== '') {
        texts.push({ text: a[key], evidence: evidenceOf(parent, spawn), label: `create_session.${key}` });
      }
    }
  } else if (spawn.type === 'user.message' || spawn.type === 'assistant.message') {
    texts.push({ text: messageText(spawn), evidence: evidenceOf(parent, spawn), label: spawn.type });
  }
  const before = lastAssistantBefore(parent, spawn);
  if (before) texts.push({ text: messageText(before), evidence: evidenceOf(parent, before), label: '직전 assistant 메시지' });
  return { texts };
}

function classify(texts: string[], evidence: Evidence[]): Draft<BranchKind | null> {
  const joined = texts.join('\n');
  const matched = KIND_RULES.filter(([, re]) => re.test(joined)).map(([kind]) => kind);
  if (matched.length === 1) return { value: matched[0], status: '초안', evidence };
  return {
    value: null,
    status: '미확인',
    evidence,
    note: matched.length === 0 ? '종류를 가리키는 표현이 없음' : `여러 종류 표현이 함께 있음: ${matched.join(', ')}`,
  };
}

function buildBranch(
  parent: SessionRecord,
  child: SessionRecord,
  childRequest: RequestExtraction,
  source: Branch['source'],
  spawn: RawEvent | undefined,
): Branch {
  const context = spawnContext(parent, spawn);
  const evidence = [
    ...(spawn ? [evidenceOf(parent, spawn)] : []),
    ...(childRequest.firstRequest ? [childRequest.firstRequest] : []),
  ];
  const parentReason = context.texts.find((t) => t.label !== 'create_session.prompt' && t.label !== 'create_session.name');
  let reason: Draft<string | null>;
  if (parentReason) {
    reason = { value: firstSentence(parentReason.text), status: '초안', evidence: [parentReason.evidence], note: `부모의 ${parentReason.label}` };
  } else if (childRequest.goal.value) {
    reason = { value: childRequest.goal.value, status: '초안', evidence: childRequest.goal.evidence, note: '부모 쪽 이유가 없어 자식 첫 요청의 목표로 대신함' };
  } else {
    reason = { value: null, status: '미확인', evidence, note: '부모 생성 시점 대화와 자식 첫 요청 모두 없음' };
  }
  const childFirst = firstUserMessage(child);
  const childText = childFirst ? messageText(childFirst) : '';
  return {
    parent: parent.sessionId,
    child: child.sessionId,
    source,
    reason,
    kind: classify([...context.texts.map((t) => t.text), childText], evidence),
    evidence,
  };
}

export function buildLineage(input: LoadResult): LineageReport {
  const byId = new Map(input.sessions.map((s) => [s.sessionId, s]));
  const requests = new Map(input.sessions.map((s) => [s.sessionId, extractRequest(s)]));
  const branches: Branch[] = [];
  const unresolvedSpawns: UnresolvedSpawn[] = [];
  const unlinked: UnlinkedSession[] = [];
  const parentOf = new Map<string, string>();
  const issues = [...input.issues];

  const addBranch = (parent: SessionRecord, child: SessionRecord, source: Branch['source'], spawn: RawEvent | undefined) => {
    const existing = parentOf.get(child.sessionId);
    if (existing !== undefined) {
      if (existing !== parent.sessionId) {
        issues.push({ kind: 'relation_error', path: child.file, detail: `부모가 둘 이상: ${existing}, ${parent.sessionId}` });
      }
      return;
    }
    if (child.sessionId === parent.sessionId) return;
    parentOf.set(child.sessionId, parent.sessionId);
    branches.push(buildBranch(parent, child, requests.get(child.sessionId)!, source, spawn));
  };

  for (const relation of input.manualRelations) {
    const parent = byId.get(relation.parent);
    const child = byId.get(relation.child);
    if (!child) {
      issues.push({ kind: 'relation_error', path: 'relations.json', line: relation.line, detail: `자식 세션 기록 없음: ${relation.child}` });
      continue;
    }
    if (!parent) {
      unlinked.push({ sessionId: relation.child, reason: `relations.json의 부모 세션 기록 없음: ${relation.parent}` });
      parentOf.set(relation.child, relation.parent);
      continue;
    }
    const spawn = relation.parentEventId ? parent.events.find((e) => e.id === relation.parentEventId) : undefined;
    if (relation.parentEventId && !spawn) {
      issues.push({ kind: 'relation_error', path: 'relations.json', line: relation.line, detail: `부모 이벤트 없음: ${relation.parentEventId}` });
    }
    addBranch(parent, child, 'relations.json', spawn);
  }

  for (const parent of input.sessions) {
    for (const start of parent.events) {
      if (start.type !== 'tool.execution_start' || !SPAWN_TOOL.test(textOf(start.data.toolName))) continue;
      const complete = parent.events.find((e) => e.type === 'tool.execution_complete' && e.data.toolCallId === start.data.toolCallId);
      const resultText = complete ? textOf(complete.data.result) : '';
      const child = input.sessions.find((s) => s.sessionId !== parent.sessionId && resultText.includes(s.sessionId));
      if (child) {
        addBranch(parent, child, 'create_session 결과', start);
      } else {
        unresolvedSpawns.push({
          parent: parent.sessionId,
          evidence: evidenceOf(parent, start),
          detail: complete ? '결과에 입력에 있는 세션 ID가 없음' : '완료 이벤트 없음',
        });
      }
    }
  }

  const hasChildren = new Set(branches.map((b) => b.parent));
  const roots: string[] = [];
  for (const session of input.sessions) {
    if (parentOf.has(session.sessionId)) continue;
    if (hasChildren.has(session.sessionId)) roots.push(session.sessionId);
    else unlinked.push({ sessionId: session.sessionId, reason: '부모·자식 관계 기록 없음' });
  }

  return {
    sessions: input.sessions.map((s) => ({ sessionId: s.sessionId, file: s.file, request: requests.get(s.sessionId)! })),
    branches,
    roots,
    unlinked,
    unresolvedSpawns,
    issues,
  };
}
