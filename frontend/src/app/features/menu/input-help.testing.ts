/**
 * Names the inputs a person could not make sense of: no visible label, or nothing that says what to type.
 * Search boxes and filters in a toolbar may use an aria-label with a placeholder or worded options instead.
 */
export function inputsWithoutHelp(root: HTMLElement): string[] {
  const fields = [...root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea')];
  return fields.flatMap((field) => {
    const label = field.closest('label')?.cloneNode(true) as HTMLElement | undefined;
    const hint = label?.querySelector('.field-hint, .field-warning');
    label?.querySelectorAll('input, select, textarea, small').forEach((part) => part.remove());
    const named = !!label?.textContent?.trim() || !!field.getAttribute('aria-label');
    const chooses = field instanceof HTMLSelectElement || ['checkbox', 'radio', 'file'].includes(field.type);
    const explained = chooses || !!field.placeholder || !!hint;
    return named && explained ? [] : [field.name || field.outerHTML];
  });
}
