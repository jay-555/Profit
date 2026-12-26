export type StepStatus = 'complete' | 'incomplete' | 'unknown';
export interface SetupStep { scope?: string;  title: string; description: string; route: string; status: StepStatus; }
export function progress(steps: readonly SetupStep[]): number {
  return steps.length ? Math.round(100 * steps.filter(s => s.status === 'complete').length / steps.length) : 0;
}
export async function check(read: () => Promise<boolean>): Promise<StepStatus> {
  try { return await read() ? 'complete' : 'incomplete'; } catch { return 'unknown'; }
}

export function readiness(steps: readonly SetupStep[]): StepStatus {
  if (steps.some(s => s.status === 'incomplete')) return 'incomplete';
  return steps.length && steps.every(s => s.status === 'complete') ? 'complete' : 'unknown';
}
export function nextStep(steps: readonly SetupStep[]): SetupStep | undefined {
  return steps.find(s => s.status === 'incomplete') ?? steps.find(s => s.status === 'unknown');
}
