import { Injectable } from '@angular/core';
import { Permission } from '../models/rbac.models';

/** What the last refused page needed, so the page shown instead can name the feature. */
@Injectable({ providedIn: 'root' })
export class RefusedAccessService {
  permission: Permission | null = null;

  /** Read once: a later refusal for another reason must not name this feature. */
  take(): Permission | null {
    const permission = this.permission;
    this.permission = null;
    return permission;
  }
}
