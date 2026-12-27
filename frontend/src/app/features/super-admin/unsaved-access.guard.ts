import { inject } from '@angular/core';
import { CanDeactivateFn } from '@angular/router';
import { ConfirmService } from '../../shared/ui/confirm.service';

/** Asks before leaving the access page with changes that are not saved. */
export const unsavedAccessGuard: CanDeactivateFn<{ changed(): number }> = page =>
  !page.changed() || inject(ConfirmService).ask({
    title: 'Leave without saving?',
    message: 'The access changes on this page are not saved yet.',
    confirmLabel: 'Leave',
    cancelLabel: 'Keep editing'
  });
