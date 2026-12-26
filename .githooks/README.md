# Credential protection

After cloning, install [Gitleaks](https://github.com/gitleaks/gitleaks) on PATH (tested with 8.30.1) and run these commands from the repository root.

```sh
git config --local core.hooksPath .githooks
git hook run pre-commit
```

On Windows the hooks also accept a local installation at `.git/gitleaks/gitleaks.exe`.
For Angular development, copy `frontend/src/environments/environment.development.example.ts` to `environment.development.ts` in the same directory if missing. Only public values belong in the browser. Keep backend passwords and Supabase service keys in .NET user secrets for development and the deployment secret store for production.

The hooks reject sensitive file names even when force-added and scan staged changes and outgoing history. A blocked push may include a secret deleted in a later commit. Remove the secret from every affected outgoing commit. Rotate any exposed credentials.

Local hooks can be skipped. Enable push protection on the hosting service as a second layer. Never rely on scanners to detect every secret.
