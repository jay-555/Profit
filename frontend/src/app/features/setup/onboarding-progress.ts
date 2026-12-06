export type StepStatus = 'complete' | 'incomplete' | 'unknown';
export interface SetupStep { title: string; description: string; route: string; status: StepStatus; }
export function progress(steps: readonly SetupStep[]): number {
  return steps.length ? Math.round(100 * steps.filter(s => s.status === 'complete').length / steps.length) : 0;
}
export async function check(read: () => Promise<boolean>): Promise<StepStatus> {
  try { return await read() ? 'complete' : 'incomplete'; } catch { return 'unknown'; }
}
