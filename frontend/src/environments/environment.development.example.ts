// Copy to environment.development.ts for local development.
// Only the public client key belongs here. Keep service credentials in .NET user secrets.
export const environment = {
  production: false,
  apiBaseUrl: '/api',
  supabase: {
    url: 'https://your_project_ref.supabase.co',
    anonKey: 'your_publishable_key'
  }
};
