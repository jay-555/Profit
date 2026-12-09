namespace HospitalityOS.Application.Abstractions.Admin;

public sealed class SupabaseAdminException(int statusCode, string message) : Exception(message)
{
    public int StatusCode { get; } = statusCode;
}
