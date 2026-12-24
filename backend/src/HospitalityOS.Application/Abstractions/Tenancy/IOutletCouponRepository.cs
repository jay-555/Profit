namespace HospitalityOS.Application.Abstractions.Tenancy;

public sealed record OutletCoupon(Guid Id, string Code, string Kind, long Value, long MinSubtotalMinor, bool Active, DateTimeOffset CreatedAt);

/// <summary>Available is false until the database has the coupons table.</summary>
public sealed record OutletCouponList(bool Available, IReadOnlyList<OutletCoupon> Coupons);

public sealed record CreateOutletCoupon(string Code, string Kind, long Value, long MinSubtotalMinor);

public enum CouponWriteOutcome { Saved, Invalid, Duplicate, NotFound, NotSetUp }

public sealed record CouponWriteResult(CouponWriteOutcome Outcome, OutletCoupon? Coupon = null);

public interface IOutletCouponRepository
{
    Task<OutletCouponList> ListAsync(Guid tenantId, Guid outletId, CancellationToken ct);
    Task<CouponWriteResult> CreateAsync(Guid tenantId, Guid outletId, CreateOutletCoupon coupon, CancellationToken ct);
    Task<CouponWriteResult> DisableAsync(Guid tenantId, Guid outletId, Guid couponId, CancellationToken ct);
}
