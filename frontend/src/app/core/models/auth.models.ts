export interface AuthCredentials {
  email: string;
  password: string;
}

export interface ApiMeResponse {
  userId: string | null;
  email: string | null;
  role: string | null;
}

export interface AuthActionResult {
  success: boolean;
  requiresEmailConfirmation?: boolean;
  error?: string;
}
