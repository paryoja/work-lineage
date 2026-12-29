// Rule-based extraction from a session's first request and plan approval messages.
// No model is called: anything that needs interpretation beyond these rules is reported as 미확인.
import type { RawEvent, SessionRecord } from './load.ts';

export type Evidence = {
  sessionId: string;
  file: string;
  line: number;
  eventId?: string;
  eventType: string;
  messageLine?: number;
};

export type Draft<T> = { value: T; status: '초안' | '미확인'; evidence: Evidence[]; note?: string };

export type StepKind = 'PR' | '배포' | '수동' | '미확인';

export type PlannedStep = {
  id: string;
  order: number;
  title: string;
  kind: StepKind;
  part?: number;
  dependsOn: string[];
  dependency: '앞 단계 완료 후' | '병렬' | '순서만 있음(의존 미확인)' | '없음';
  completion?: '확인 안 됨';
  evidence: Evidence;
};

export type Constraint = { kind: '조건' | '금지사항'; text: string; evidence: Evidence };

export type RequestExtraction = {
  firstRequest?: Evidence;
  goal: Draft<string | null>;
  constraints: Constraint[];
  steps: PlannedStep[];
  stepSources: Evidence[];
};

export function evidenceOf(session: SessionRecord, event: RawEvent, messageLine?: number): Evidence {
  return {
    sessionId: session.sessionId,
    file: session.file,
    line: event.line,
    eventId: event.id,
    eventType: event.type,
    ...(messageLine === undefined ? {} : { messageLine }),
  };
}

export function messageText(event: RawEvent): string {
  return typeof event.data.content === 'string' ? event.data.content : '';
}

type Line = { text: string; lineNo: number };
type Section = { heading: string; level: number; lines: Line[] };

/** Splits markdown into sections by heading, dropping fenced code blocks. */
export function sections(text: string): Section[] {
  const result: Section[] = [{ heading: '', level: 0, lines: [] }];
  let inFence = false;
  text.split('\n').forEach((raw, index) => {
    if (/^\s*```/.test(raw)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;
    const heading = /^(#{1,6})\s+(.*)$/.exec(raw);
    if (heading) {
      result.push({ heading: heading[2].trim(), level: heading[1].length, lines: [] });
      return;
    }
    result[result.length - 1].lines.push({ text: raw, lineNo: index + 1 });
  });
  return result;
}

/** Lines of the first section whose heading matches, including its nested subsections. */
function sectionBody(all: Section[], pattern: RegExp): { section: Section; lines: Line[] } | undefined {
  const start = all.findIndex((s) => s.level > 0 && pattern.test(s.heading));
  if (start < 0) return undefined;
  const lines = [...all[start].lines];
  for (let i = start + 1; i < all.length && all[i].level > all[start].level; i++) lines.push(...all[i].lines);
  return { section: all[start], lines };
}

function firstParagraph(lines: Line[]): Line[] {
  const out: Line[] = [];
  for (const line of lines) {
    if (line.text.trim() === '') {
      if (out.length > 0) break;
      continue;
    }
    out.push(line);
  }
  return out;
}

const GOAL_HEADING = /목표|goal|operator feedback|요청|request/i;
const PLAN_HEADINGS = /approved plan|승인(된|한)?\s*계획|계획|plan|단계|steps?|순서/i;

function extractGoal(session: SessionRecord, event: RawEvent): Draft<string | null> {
  const all = sections(messageText(event));
  // Document order wins: a request's own goal section comes before goals quoted from an attached plan.
  for (const section of all) {
    if (section.level === 0 || !GOAL_HEADING.test(section.heading)) continue;
    const para = firstParagraph(section.lines);
    if (para.length > 0) {
      return {
        value: para.map((l) => l.text.trim()).join(' '),
        status: '초안',
        evidence: [evidenceOf(session, event, para[0].lineNo)],
        note: `"${section.heading}" 절의 첫 문단`,
      };
    }
  }
  const leading = firstParagraph(all[0].lines);
  const fallback = leading.length > 0 ? leading : firstParagraph(all.flatMap((s) => s.lines));
  if (fallback.length === 0) {
    return { value: null, status: '미확인', evidence: [evidenceOf(session, event)], note: '첫 요청에 본문이 없음' };
  }
  return {
    value: fallback.map((l) => l.text.trim()).join(' '),
    status: '초안',
    evidence: [evidenceOf(session, event, fallback[0].lineNo)],
    note: '첫 요청의 첫 문단',
  };
}

const PROHIBITION = /하지\s*(마|말|않)|말\s*것|금지|never\b|do not\b|don't\b|must not\b|않는다/i;
const CONDITION = /해야|반드시|필수|조건|must\b|should\b|required/i;

function extractConstraints(session: SessionRecord, event: RawEvent): Constraint[] {
  const out: Constraint[] = [];
  for (const section of sections(messageText(event))) {
    for (const line of section.lines) {
      const body = line.text.replace(/^\s*([-*]|\d+[.)])\s+/, '').trim();
      for (const text of body.split(/(?<=[.!?。;])\s+/)) {
        if (text === '') continue;
        const kind = PROHIBITION.test(text) ? '금지사항' : CONDITION.test(text) ? '조건' : undefined;
        if (kind) out.push({ kind, text, evidence: evidenceOf(session, event, line.lineNo) });
      }
    }
  }
  return out;
}

function stepKind(text: string): StepKind {
  if (/배포|deploy|release|롤아웃/i.test(text)) return '배포';
  if (/\bPR\b|pull request|머지|merge/i.test(text)) return 'PR';
  if (/수동|manual|직접/i.test(text)) return '수동';
  return '미확인';
}

function stepPart(text: string): number | undefined {
  const match = /part\s*(\d+)|(\d+)\s*부\b/i.exec(text);
  return match ? Number(match[1] ?? match[2]) : undefined;
}

function stepTitle(text: string): string {
  const bold = /^\*\*(.+?)\*\*/.exec(text);
  if (bold) return bold[1].trim();
  return text.split(/\s+[—–]\s+/)[0].trim();
}

const PARALLEL = /병렬|동시에|in parallel|parallel/i;
const AFTER_PREVIOUS = /(앞|이전)\s*단계|(완료|머지|merge|배포|끝난|끝낸)\s*(후|뒤|다음)|이후|\bafter\b|\bthen\b/i;
const ARROW = /\s*(?:→|->)\s*/;

function makeStep(
  session: SessionRecord,
  event: RawEvent,
  order: number,
  text: string,
  lineNo: number,
  dependsOn: string[],
  dependency: PlannedStep['dependency'],
): PlannedStep {
  const title = stepTitle(text);
  // A bold or dash-separated title names the step; the rest is explanation that may mention other kinds.
  const kind = stepKind(title !== text.trim() ? title : text);
  return {
    id: `${session.sessionId}:${event.line}:${order}`,
    order,
    title,
    kind,
    part: stepPart(text),
    dependsOn,
    dependency,
    ...(kind === '배포' ? { completion: '확인 안 됨' as const } : {}),
    evidence: evidenceOf(session, event, lineNo),
  };
}

/**
 * Planned steps come only from explicit structure: `A → B → C` chains (sequential),
 * numbered lists (ordered; dependent only when an item says so), and lists under a
 * "병렬/parallel" marker (no dependency). Time order of sessions is never used.
 */
export function extractSteps(session: SessionRecord, event: RawEvent, startOrder = 1): PlannedStep[] {
  const all = sections(messageText(event));
  const found = sectionBody(all, PLAN_HEADINGS);
  // Plans pasted into a request often reuse the outer heading level, leaving the plan heading empty.
  const plan = found && found.lines.some((l) => /^\s*([-*]|\d+[.)])\s+/.test(l.text)) ? found : undefined;
  const lines = plan ? plan.lines : all.flatMap((s) => s.lines);
  const parallelHeading = plan ? PARALLEL.test(plan.section.heading) : false;
  const steps: PlannedStep[] = [];
  let order = startOrder;
  let prevInList: PlannedStep | undefined;
  let inList = false;
  let parallelList = parallelHeading;
  let lastPlain = '';

  for (const line of lines) {
    const raw = line.text;
    const numbered = /^(\d+)[.)]\s+(.*)$/.exec(raw.trim());
    const bullet = /^[-*]\s+(.*)$/.exec(raw);
    const itemText = numbered?.[2] ?? bullet?.[1];
    const parts = raw.replace(/^\s*([-*]|\d+[.)])\s+/, '').split(ARROW).map((p) => p.trim());

    if (parts.length >= 2 && parts.every((p) => p !== '' && p.length <= 80)) {
      let prev: PlannedStep | undefined;
      for (const part of parts) {
        const step = makeStep(session, event, order++, part, line.lineNo, prev ? [prev.id] : [], prev ? '앞 단계 완료 후' : '없음');
        steps.push(step);
        prev = step;
      }
      inList = false;
      continue;
    }

    const isTopLevel = itemText !== undefined && !/^\s{2,}/.test(raw);
    if (itemText !== undefined && isTopLevel && (numbered || parallelList || (bullet && PARALLEL.test(lastPlain)))) {
      if (!inList) {
        inList = true;
        prevInList = undefined;
        parallelList = parallelHeading || PARALLEL.test(lastPlain);
      }
      let step: PlannedStep;
      if (parallelList) {
        step = makeStep(session, event, order++, itemText, line.lineNo, [], '병렬');
      } else if (prevInList && AFTER_PREVIOUS.test(itemText)) {
        step = makeStep(session, event, order++, itemText, line.lineNo, [prevInList.id], '앞 단계 완료 후');
      } else {
        step = makeStep(session, event, order++, itemText, line.lineNo, [], prevInList ? '순서만 있음(의존 미확인)' : '없음');
      }
      steps.push(step);
      prevInList = step;
      continue;
    }

    if (raw.trim() === '' || /^\s+\S/.test(raw)) continue;
    inList = false;
    parallelList = parallelHeading;
    lastPlain = itemText === undefined ? raw : '';
  }
  return steps;
}

const PLAN_APPROVAL = /approved plan|승인(된|한)\s*계획/i;

export function firstUserMessage(session: SessionRecord): RawEvent | undefined {
  return session.events.find((e) => e.type === 'user.message' && messageText(e).trim() !== '');
}

export function extractRequest(session: SessionRecord): RequestExtraction {
  const first = firstUserMessage(session);
  if (!first) {
    return {
      goal: { value: null, status: '미확인', evidence: [], note: '사용자 요청(user.message)이 없음' },
      constraints: [],
      steps: [],
      stepSources: [],
    };
  }
  const sources = [first, ...session.events.filter((e) => e !== first && e.type === 'user.message' && sections(messageText(e)).some((s) => PLAN_APPROVAL.test(s.heading)))];
  const steps: PlannedStep[] = [];
  for (const source of sources) steps.push(...extractSteps(session, source, steps.length + 1));
  return {
    firstRequest: evidenceOf(session, first),
    goal: extractGoal(session, first),
    constraints: extractConstraints(session, first),
    steps,
    stepSources: sources.map((s) => evidenceOf(session, s)),
  };
}
