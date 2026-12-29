// Usage: node scripts/extract-lineage.ts --input <copy-dir> [--json <out.json>]
// <copy-dir> holds copies of session-state directories (`<sessionId>/events.jsonl`) and an
// optional relations.json. Live session stores under ~/.copilot are refused: work on copies.
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { loadInput } from './lib/load.ts';
import { buildLineage } from './lib/lineage.ts';
import { renderTree } from './lib/render.ts';

const { values } = parseArgs({ options: { input: { type: 'string' }, json: { type: 'string' } } });

if (!values.input) {
  console.error('사용법: npm run extract -- --input <세션 기록 사본 디렉터리> [--json <출력 파일>]');
  process.exit(2);
}

const input = resolve(values.input);
const live = resolve(homedir(), '.copilot');
if (input === live || input.startsWith(live + sep)) {
  console.error(`원본 세션 저장소(${live})는 읽지 않는다. 작업공간에 사본을 만든 뒤 그 경로를 지정한다.`);
  process.exit(2);
}

const report = buildLineage(loadInput(input));
if (values.json) writeFileSync(values.json, JSON.stringify(report, null, 2));
console.log(renderTree(report));
console.log(
  `세션 ${report.sessions.length}개, 줄기 ${report.roots.length}개, 가지 ${report.branches.length}개, ` +
    `연결되지 않은 세션 ${report.unlinked.length}개, 기록 문제 ${report.issues.length}개`,
);

if (report.sessions.length === 0 || report.issues.length > 0) process.exit(1);
