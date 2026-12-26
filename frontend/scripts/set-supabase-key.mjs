// Puts the public Supabase key into the release build. Run from frontend/ with SUPABASE_ANON_KEY set; the Dockerfile does this.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const PLACEHOLDER = 'YOUR_SUPABASE_ANON_KEY';

/** Everyone who opens the app can read this key, so only the public one may go in. */
export function withKey(source, key) {
  if (!key) throw new Error('SUPABASE_ANON_KEY is not set. Use the public (anon or publishable) key from Supabase.');
  if (!isPublic(key)) throw new Error('SUPABASE_ANON_KEY is not the public key. Never use the secret or service_role key here.');
  if (!source.includes(PLACEHOLDER)) throw new Error('environment.ts has no key placeholder to fill in.');
  return source.replace(PLACEHOLDER, key);
}

function isPublic(key) {
  if (/^sb_publishable_[\w-]+$/.test(key)) return true;
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) return false;
  try { return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role === 'anon'; }
  catch { return false; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = 'src/environments/environment.ts';
  try { writeFileSync(file, withKey(readFileSync(file, 'utf8'), process.env.SUPABASE_ANON_KEY?.trim())); }
  catch (error) { console.error(error.message); process.exit(1); }
}
