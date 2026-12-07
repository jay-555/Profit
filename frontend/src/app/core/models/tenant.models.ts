import { Permission } from './rbac.models';

export interface TenantSummary {
  tenantId: string;
  name: string;
  slug: string;
  role: string;
  permissions?: Permission[];
}

export interface TenantContextInfo {
  tenantId: string;
  name: string;
  slug: string;
  role: string;
  permissions?: Permission[];
}
