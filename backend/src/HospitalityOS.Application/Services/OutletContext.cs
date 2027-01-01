using HospitalityOS.Application.Abstractions.Tenancy;
namespace HospitalityOS.Application.Services;
public sealed class OutletContext : IOutletContext
{
    public Guid? OutletId { get; private set; }
    public void SetOutlet(Guid outletId) => OutletId = outletId;
}
