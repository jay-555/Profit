using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public interface IDbConnectionFactory
{
    ValueTask<NpgsqlConnection> OpenConnectionAsync(CancellationToken cancellationToken = default);
}
