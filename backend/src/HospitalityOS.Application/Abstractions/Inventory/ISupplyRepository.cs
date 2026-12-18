namespace HospitalityOS.Application.Abstractions.Inventory;

public record SupplyScope(Guid TenantId, Guid OutletId, Guid ActorId);
public record PurchaseItem(Guid ItemId, decimal Quantity, decimal UnitCost);
public record SupplyRequest(Guid OperationId, string Action, Guid? SupplierId = null,
    Guid? OrderId = null, Guid? DestinationId = null, Guid? ItemId = null,
    decimal Quantity = 0, PurchaseItem[]? Lines = null, string? Reference = null);
public record PurchaseLine(Guid ItemId, string Name, string Unit, decimal Quantity, decimal Received, decimal UnitCost);
public record PurchaseOrder(Guid Id, long Number, string Supplier, string Status, DateTime CreatedAt, List<PurchaseLine> Lines);
public sealed class SupplyConflict(string message) : Exception(message) { }
public interface ISupplyRepository
{
    Task<List<PurchaseOrder>> List(SupplyScope scope, bool history, int offset, CancellationToken ct);
    Task Apply(SupplyScope scope, SupplyRequest request, CancellationToken ct);
}
