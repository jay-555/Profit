using HospitalityOS.Application.Abstractions.Tenancy;
using Xunit;

public sealed class OpeningRequestFingerprintTests
{
    [Fact]
    public void DeskOpeningAllowsNoCustomerAndKeepsItsIdentitySeparateFromWaiterOpening()
    {
        var key = new byte[32];
        var tenant = Guid.NewGuid(); var outlet = Guid.NewGuid(); var actor = Guid.NewGuid();
        var operation = Guid.NewGuid(); var table = Guid.NewGuid();
        var customer = new DiningCustomerInput("9876543210", null);

        var withoutCustomer = OpeningRequestFingerprint.ComputeDeskOpening(key, tenant, outlet, actor, operation, table, 0, 2, null);
        var withCustomer = OpeningRequestFingerprint.ComputeDeskOpening(key, tenant, outlet, actor, operation, table, 0, 2, customer);
        var waiter = OpeningRequestFingerprint.Compute(key, tenant, outlet, actor, operation, table, 0, 2, customer);

        Assert.Equal(withoutCustomer, OpeningRequestFingerprint.ComputeDeskOpening(key, tenant, outlet, actor, operation, table, 0, 2, null));
        Assert.False(withoutCustomer.SequenceEqual(withCustomer));
        Assert.False(waiter.SequenceEqual(withCustomer));
    }

    [Fact]
    public void CanonicalFingerprintBindsScopeAndPayloadWithoutStoringCustomerDetails()
    {
        var key = new byte[32];
        var tenant=Guid.NewGuid(); var outlet=Guid.NewGuid(); var actor=Guid.NewGuid();
        var operation=Guid.NewGuid(); var table=Guid.NewGuid();
        byte[] Digest(DiningCustomerInput customer, int guests=2, Guid? op=null, byte[]? secret=null)
            => OpeningRequestFingerprint.Compute(secret??key,tenant,outlet,actor,op??operation,table,3,guests,customer);
        var first=Digest(new("98765 43210"," Rahul "));
        Assert.Equal(32,first.Length);
        Assert.Equal(first,Digest(new("+919876543210","Rahul")));
        Assert.NotEqual(Convert.ToHexString(first),Convert.ToHexString(Digest(new("9876543210","Other"))));
        Assert.NotEqual(Convert.ToHexString(first),Convert.ToHexString(Digest(new("9876543210","Rahul"),3)));
        Assert.NotEqual(Convert.ToHexString(first),Convert.ToHexString(Digest(new("9876543210","Rahul"),op:Guid.NewGuid())));
        Assert.NotEqual(Convert.ToHexString(first),Convert.ToHexString(Digest(new("9876543210","Rahul"),secret:Enumerable.Repeat((byte)1,32).ToArray())));
        Assert.Throws<ArgumentException>(()=>Digest(new("9876543210","Rahul"),secret:new byte[16]));
    }
}
