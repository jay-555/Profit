namespace HospitalityOS.Application.Abstractions.Admin;

/// <summary>
/// Server-side client for Supabase Auth Admin operations.
/// </summary>
public interface ISupabaseAuthAdminClient
{
    Task<Guid> CreateConfirmedUserAsync(
        string email,
        string password,
        CancellationToken cancellationToken = default);
}
