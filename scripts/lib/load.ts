// Reads copies of Copilot CLI session-state directories (one `<sessionId>/events.jsonl` per session)
// and an optional `relations.json`. Only the event shape observed in real records is supported:
// each line is `{ type, id, timestamp, data }` and the first event is `session.start` with `data.sessionId`.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export type RawEvent = {
  line: number;
  type: string;
  id?: string;
  timestamp?: string;
  data: Record<string, unknown>;
};

export type SessionRecord = {
  sessionId: string;
  file: string;
  events: RawEvent[];
};

export type IssueKind =
  | 'unsupported_format'
  | 'missing_file'
  | 'read_error'
  | 'parse_error'
  | 'relation_error';

export type LoadIssue = { kind: IssueKind; path: string; line?: number; detail: string };

export type ManualRelation = { parent: string; child: string; parentEventId?: string; line: number };

export type LoadResult = {
  sessions: SessionRecord[];
  manualRelations: ManualRelation[];
  issues: LoadIssue[];
};

export const RELATIONS_FILE = 'relations.json';
const EVENTS_FILE = 'events.jsonl';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function loadSession(root: string, dir: string, issues: LoadIssue[]): SessionRecord | undefined {
  const path = join(dir, EVENTS_FILE);
  const rel = relative(root, path);
  if (!existsSync(path)) {
    issues.push({ kind: 'missing_file', path: relative(root, dir), detail: `${EVENTS_FILE} 없음` });
    return undefined;
  }
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    issues.push({ kind: 'read_error', path: rel, detail: String(error) });
    return undefined;
  }

  const events: RawEvent[] = [];
  text.split('\n').forEach((raw, index) => {
    if (raw.trim() === '') return;
    const line = index + 1;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      issues.push({ kind: 'parse_error', path: rel, line, detail: 'JSON이 아닌 줄' });
      return;
    }
    if (!isRecord(parsed) || typeof parsed.type !== 'string' || !isRecord(parsed.data)) {
      issues.push({ kind: 'parse_error', path: rel, line, detail: '{type, data} 형태가 아닌 이벤트' });
      return;
    }
    events.push({
      line,
      type: parsed.type,
      id: typeof parsed.id === 'string' ? parsed.id : undefined,
      timestamp: typeof parsed.timestamp === 'string' ? parsed.timestamp : undefined,
      data: parsed.data,
    });
  });

  const start = events[0];
  const sessionId = start?.type === 'session.start' ? start.data.sessionId : undefined;
  if (typeof sessionId !== 'string' || sessionId === '') {
    issues.push({
      kind: 'unsupported_format',
      path: rel,
      detail: '첫 이벤트가 data.sessionId가 있는 session.start가 아님',
    });
    return undefined;
  }
  return { sessionId, file: rel, events };
}

function loadRelations(root: string, issues: LoadIssue[]): ManualRelation[] {
  const path = join(root, RELATIONS_FILE);
  if (!existsSync(path)) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    issues.push({ kind: 'relation_error', path: RELATIONS_FILE, detail: `읽기 실패: ${String(error)}` });
    return [];
  }
  const list = isRecord(parsed) ? parsed.relations : undefined;
  if (!Array.isArray(list)) {
    issues.push({ kind: 'relation_error', path: RELATIONS_FILE, detail: '{ "relations": [...] } 형태가 아님' });
    return [];
  }
  const relations: ManualRelation[] = [];
  list.forEach((item: unknown, index) => {
    if (!isRecord(item) || typeof item.parent !== 'string' || typeof item.child !== 'string') {
      issues.push({
        kind: 'relation_error',
        path: RELATIONS_FILE,
        line: index + 1,
        detail: `relations[${index}]에 parent/child 문자열이 없음`,
      });
      return;
    }
    relations.push({
      parent: item.parent,
      child: item.child,
      parentEventId: typeof item.parentEventId === 'string' ? item.parentEventId : undefined,
      line: index + 1,
    });
  });
  return relations;
}

export function loadInput(root: string): LoadResult {
  const issues: LoadIssue[] = [];
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    return { sessions: [], manualRelations: [], issues: [{ kind: 'read_error', path: root, detail: '입력 디렉터리가 없음' }] };
  }
  const sessions: SessionRecord[] = [];
  for (const name of readdirSync(root).sort()) {
    const dir = join(root, name);
    if (!statSync(dir).isDirectory()) continue;
    const session = loadSession(root, dir, issues);
    if (session) sessions.push(session);
  }
  return { sessions, manualRelations: loadRelations(root, issues), issues };
}
