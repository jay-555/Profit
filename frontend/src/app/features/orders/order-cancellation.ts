export const cancellationPresets=['Customer changed their mind','Incorrect order entered','Duplicate order','Item unavailable','Customer left the restaurant','Restaurant operational issue','Other'] as const;
export function cancellationReason(preset:string,note:string):string|null {
  if(!cancellationPresets.some(p=>p===preset))return null;
  const detail=note.trim();
  const reason=preset==='Other'?detail:detail?preset+': '+detail:preset;
  return reason.length>0&&reason.length<=500&&!/[\x00-\x1f\x7f-\x9f]/.test(reason)?reason:null;
}
