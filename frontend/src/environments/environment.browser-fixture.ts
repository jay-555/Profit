// Isolated synthetic browser tests only; never use hosted credentials.
export const environment = {
  production: false,
  apiBaseUrl: '/api',
  supabase: {
    url: 'https://your_project_ref.supabase.co',
    anonKey: 'YOUR_SUPABASE_ANON_KEY'
  }
};
