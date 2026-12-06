namespace HospitalityOS.Application.Abstractions.Tenancy;
public interface IOutletContext
{
    Guid? OutletId { get; }
    void SetOutlet(Guid outletId);
}
