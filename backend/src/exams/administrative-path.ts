import { combinedPlan } from './combined-plan';

export type ExamPathDecision = { stageCode: string; mode: 'ALLOW' | 'PASS' };
export type ExamPathStatus = 'PASSED' | 'ADMIN_PASSED' | 'SKIPPED' | 'AVAILABLE' | 'PENDING' | 'CLOSED';

export function orderedExamPath(sections: Array<{ code: string; name: string; isRequired: boolean }>) {
  const seen = new Set<string>();
  const combined = combinedPlan();
  const path = sections.flatMap(section => {
    const rows = [{ code: section.code, name: section.name, isRequired: section.isRequired }];
    if (section.code.startsWith('JUZ-')) {
      const completed = 31 - Number(section.code.slice(4));
      for (const stage of combined.filter(item => item.at === completed)) {
        rows.push({ code: stage.code, name: stage.label, isRequired: true });
        seen.add(stage.code);
      }
    }
    return rows;
  });
  return path.concat(combined.filter(stage => !seen.has(stage.code)).map(stage => ({
    code: stage.code, name: stage.label, isRequired: true,
  })));
}

export function resolveExamPath(
  path: ReturnType<typeof orderedExamPath>, decision: ExamPathDecision | null,
  passed: ReadonlySet<string>, completed: ReadonlySet<string>, pending: ReadonlySet<string>,
) {
  const start = path.findIndex(row => row.code === decision?.stageCode);
  let prerequisitesMet = true;
  return path.map((row, index) => {
    let status: ExamPathStatus;
    if (passed.has(row.code)) status = 'PASSED';
    else if (index === start && decision?.mode === 'PASS') status = 'ADMIN_PASSED';
    else if (index < start) status = completed.has(row.code) ? 'CLOSED' : 'SKIPPED';
    else if (decision && !prerequisitesMet) status = 'CLOSED';
    else if (pending.has(row.code)) status = 'PENDING';
    else status = prerequisitesMet ? 'AVAILABLE' : 'CLOSED';
    if (index >= start && (row.isRequired || decision !== null) && status !== 'PASSED' && status !== 'ADMIN_PASSED') {
      prerequisitesMet = false;
    }
    return { ...row, status, hasResult: completed.has(row.code) || passed.has(row.code) };
  });
}
