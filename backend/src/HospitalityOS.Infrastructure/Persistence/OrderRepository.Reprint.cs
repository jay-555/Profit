using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;
namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>Reprinting a kitchen slip. Each reprint is its own print job, so the history shows who printed it again and when.</summary>
public sealed partial class OrderRepository
{
    public async Task<ReprintResult> ReprintAsync(Guid tenant,Guid outlet,Guid actor,Guid ticket,Guid operationId,CancellationToken ct)
    {
        if(ticket==Guid.Empty || operationId==Guid.Empty) return new(400,Error:"A kitchen ticket and a reprint id are required.",Code:"invalid_reprint");
        try{
            await using var c=new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection")??throw new InvalidOperationException("Missing database connection"));
            await c.OpenAsync(ct);
            await using var tx=await c.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted,ct);
            await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,Permissions.KotCreate,ct);
            await LiveDiningRepository.LockOutlet(c,tx,tenant,outlet,actor,ct);
            NpgsqlCommand Sql(string sql){
                var cmd=Scoped(c,tx,tenant,outlet,sql);
                cmd.Parameters.AddWithValue("ticket",ticket);cmd.Parameters.AddWithValue("operation",operationId);cmd.Parameters.AddWithValue("actor",actor);
                return cmd;
            }
            Guid session;
            await using(var find=Sql("""
                SELECT o.session_id FROM public.restaurant_kot_tickets t
                JOIN public.restaurant_orders o ON o.id=t.order_id AND o.tenant_id=t.tenant_id AND o.outlet_id=t.outlet_id
                WHERE t.id=@ticket AND t.tenant_id=@tenant AND t.outlet_id=@outlet
                """)){
                if(await find.ExecuteScalarAsync(ct) is not Guid found) return new(404,Error:"Kitchen ticket not found.",Code:"not_found");
                session=found;
            }
            await using(var prior=Sql("SELECT ticket_id FROM public.restaurant_kot_print_jobs WHERE tenant_id=@tenant AND outlet_id=@outlet AND operation_id=@operation")){
                if(await prior.ExecuteScalarAsync(ct) is Guid used){
                    if(used!=ticket) return new(409,Error:"This reprint id was already used for another ticket.",Code:"operation_conflict");
                    var replay=await ReadTicket(c,tx,tenant,outlet,session,ct);
                    await tx.CommitAsync(ct);
                    return new(200,replay,Replayed:true);
                }
            }
            // Nothing has been printed yet, so there is nothing to print again.
            await using(var any=Sql("SELECT 1 FROM public.restaurant_kot_print_jobs WHERE ticket_id=@ticket AND tenant_id=@tenant AND outlet_id=@outlet AND kind='kot' LIMIT 1")){
                if(await any.ExecuteScalarAsync(ct) is null) return new(409,Error:"This ticket was never printed. Use KOT & Print when sending.",Code:"not_printed");
            }
            await using(var insert=Sql("INSERT INTO public.restaurant_kot_print_jobs(id,tenant_id,outlet_id,ticket_id,operation_id,status,created_by,kind) VALUES(gen_random_uuid(),@tenant,@outlet,@ticket,@operation,'queued',@actor,'kot')"))
                await insert.ExecuteNonQueryAsync(ct);
            var view=await ReadTicket(c,tx,tenant,outlet,session,ct);
            await tx.CommitAsync(ct);
            return new(201,view);
        }catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable || e.SqlState==PostgresErrorCodes.UndefinedColumn){return new(503,Error:"Print schema unavailable.");}
         catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UniqueViolation){return new(409,Error:"Another reprint happened at the same moment. Try again.",Code:"operation_conflict");}
    }
}
