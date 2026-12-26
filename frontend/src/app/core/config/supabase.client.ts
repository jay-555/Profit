import { AuthClient } from '@supabase/auth-js';
import { environment } from '../../../environments/environment';

const {url, anonKey} = environment.supabase;
const project = new URL(url);

// Match the original Supabase client so existing sessions survive the upgrade.
export const supabaseAuth = new AuthClient({
  url: new URL('/auth/v1', project).href,
  storageKey: 'sb-' + project.hostname.split('.')[0] + '-auth-token',
  headers: { apikey: anonKey, Authorization: 'Bearer ' + anonKey },
  persistSession: true,
  autoRefreshToken: true,
  detectSessionInUrl: true
});
