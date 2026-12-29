import type { Evidence, PlannedStep, RequestExtraction } from './extract.ts';
import type { Branch, LineageReport } from './lineage.ts';

const short = (id: string) => id.slice(0, 8);

export function at(e: Evidence): string {
  return `${short(e.sessionId)}:${e.file}#L${e.line}${e.messageLine ? ` 메시지 ${e.messageLine}행` : ''}`;
}

function clip(text: string, max = 100): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

function stepLine(step: PlannedStep, steps: PlannedStep[]): string {
  const deps = step.dependsOn.map((id) => steps.find((s) => s.id === id)?.order).filter((n) => n !== undefined);
  const parts = [step.kind, ...(step.part ? [`part ${step.part}`] : []), ...(step.completion ? [`완료: ${step.completion}`] : [])];
  const dep = step.dependency === '앞 단계 완료 후' ? ` ← ${deps.join(', ')} 완료 후` : step.dependency === '없음' ? '' : ` (${step.dependency})`;
  const mark = step.dependency === '병렬' ? '∥' : '▸';
  return `${mark} ${step.order}. ${clip(step.title, 80)} [${parts.join(', ')}]${dep}  @${at(step.evidence)}`;
}

function requestLines(request: RequestExtraction, indent: string): string[] {
  const out: string[] = [];
  const goal = request.goal;
  out.push(`${indent}목표(${goal.status}): ${goal.value ? clip(goal.value) : '-'}${goal.evidence[0] ? `  @${at(goal.evidence[0])}` : ''}${goal.note ? `  (${goal.note})` : ''}`);
  for (const c of request.constraints) out.push(`${indent}${c.kind}(초안): ${clip(c.text)}  @${at(c.evidence)}`);
  if (request.steps.length > 0) {
    out.push(`${indent}계획된 단계(초안):`);
    for (const step of request.steps) out.push(`${indent}  ${stepLine(step, request.steps)}`);
  } else {
    out.push(`${indent}계획된 단계: 없음(요청·계획 승인에 명시된 단계 없음)`);
  }
  return out;
}

function branchLines(report: LineageReport, branch: Branch, indent: string, seen: Set<string>): string[] {
  const child = report.sessions.find((s) => s.sessionId === branch.child)!;
  const out = [
    `${indent}└─⑂ 가지 ${short(branch.child)} (${branch.source})`,
    `${indent}     이유(${branch.reason.status}): ${branch.reason.value ? clip(branch.reason.value) : '-'}${branch.reason.evidence[0] ? `  @${at(branch.reason.evidence[0])}` : ''}${branch.reason.note ? `  (${branch.reason.note})` : ''}`,
    `${indent}     종류(${branch.kind.status}): ${branch.kind.value ?? '-'}${branch.kind.note ? `  (${branch.kind.note})` : ''}`,
    ...requestLines(child.request, `${indent}     `),
  ];
  if (seen.has(branch.child)) return [...out, `${indent}     (순환 관계라 더 펼치지 않음)`];
  seen.add(branch.child);
  for (const b of report.branches.filter((x) => x.parent === branch.child)) out.push(...branchLines(report, b, `${indent}     `, seen));
  return out;
}

export function renderTree(report: LineageReport): string {
  const out: string[] = [];
  for (const root of report.roots) {
    const session = report.sessions.find((s) => s.sessionId === root)!;
    out.push(`줄기 ${short(root)}`, ...requestLines(session.request, '  '));
    const seen = new Set([root]);
    for (const b of report.branches.filter((x) => x.parent === root)) out.push(...branchLines(report, b, '  ', seen));
    out.push('');
  }
  if (report.unlinked.length > 0) {
    out.push('연결되지 않은 세션 (부모를 기록으로 알 수 없음, 추정해서 붙이지 않음)');
    for (const u of report.unlinked) {
      out.push(`- ${short(u.sessionId)}: ${u.reason}`);
      const session = report.sessions.find((s) => s.sessionId === u.sessionId);
      if (session) out.push(...requestLines(session.request, '    '));
    }
    out.push('');
  }
  if (report.unresolvedSpawns.length > 0) {
    out.push('자식을 찾지 못한 하위 세션 생성');
    for (const s of report.unresolvedSpawns) out.push(`- ${short(s.parent)}: ${s.detail}  @${at(s.evidence)}`);
    out.push('');
  }
  if (report.issues.length > 0) {
    out.push('기록 문제');
    for (const i of report.issues) out.push(`- [${i.kind}] ${i.path}${i.line ? `#L${i.line}` : ''}: ${i.detail}`);
    out.push('');
  }
  return out.join('\n');
}
