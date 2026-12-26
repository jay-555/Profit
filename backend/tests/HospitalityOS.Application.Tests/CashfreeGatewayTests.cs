using Xunit;
using System.Text;
using System.Text.Json;
using System.Security.Cryptography;
using HospitalityOS.Api.Controllers;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Persistence;

namespace HospitalityOS.Application.Tests;

public sealed class CashfreeGatewayTests
{
    private static readonly PaymentAttempt Attempt = new(Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),
        "gateway",87250,"pending","Cashfree",Guid.NewGuid(),null,1,"cashfree");

    [Fact]
    public void PartnerRequestsPinMerchantSandboxAndIdempotency()
    {
        var id=Guid.NewGuid();
        using var request=CashfreeGateway.Request(new("shop","cashfree_partner"),"sandbox-key","orders",new {},id);
        Assert.Equal("https://sandbox.cashfree.com/pg/orders",request.RequestUri!.AbsoluteUri);
        Assert.Equal("shop",request.Headers.GetValues("x-partner-merchantid").Single());
        Assert.Equal("sandbox-key",request.Headers.GetValues("x-partner-apikey").Single());
        Assert.Equal(id.ToString("D"),request.Headers.GetValues("x-idempotency-key").Single());
        Assert.False(request.Headers.Contains("x-client-secret"));
        Assert.Null(request.Headers.Authorization);
    }

    [Fact]
    public void OAuthNeverSendsPartnerCredentials()
    {
        using var request=CashfreeGateway.Request(new("shop","cashfree_oauth"),"token","orders/bd_test");
        Assert.Equal("Bearer token",request.Headers.Authorization!.ToString());
        Assert.False(request.Headers.Contains("x-partner-apikey"));
        Assert.False(request.Headers.Contains("x-partner-merchantid"));
        Assert.Throws<InvalidOperationException>(()=>CashfreeGateway.Request(new("shop","cashfree_partner"),"key","https://example.org"));
    }

    [Theory]
    [InlineData("SUCCESS",true,"INR",872.50,true,true)]
    [InlineData("SUCCESS",true,"INR",872.50,false,false)]
    [InlineData("PENDING",true,"INR",872.50,true,false)]
    [InlineData("SUCCESS",false,"INR",872.50,true,false)]
    [InlineData("SUCCESS",true,"USD",872.50,true,false)]
    [InlineData("SUCCESS",true,"INR",872.49,true,false)]
    public void CaptureMustMatchOriginalOrder(string status,bool captured,string currency,double amount,bool sameOrder,bool valid)
    {
        var payment=JsonSerializer.SerializeToElement(new {
            order_id=CashfreeGateway.OrderId(sameOrder?Attempt.Id:Guid.NewGuid()),
            payment_status=status,is_captured=captured,payment_currency=currency,payment_amount=amount,cf_payment_id="123"
        });
        Assert.Equal(valid,CashfreeGateway.ValidCapture(payment,Attempt));
    }

    [Fact]
    public void RefundRequiresOriginalPaymentOrderAndAmount()
    {
        var r=new GatewayRefund(Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),"order","pay",1234);
        var response=JsonSerializer.SerializeToElement(new {order_id="order",refund_id=r.Id.ToString("N"),
            cf_payment_id="pay",refund_currency="INR",refund_amount=12.34m,refund_status="SUCCESS",cf_refund_id="42"});
        Assert.Equal("processed",CashfreeGateway.VerifyRefund(response,r).State);
        Assert.Equal("review",CashfreeGateway.VerifyRefund(response,r with {Payment="another"}).State);
        Assert.Equal("review",CashfreeGateway.VerifyRefund(response,r with {Amount=1235}).State);
        Assert.Equal("review",CashfreeGateway.VerifyRefund(response,r with {Order="other"}).State);
    }

    [Fact]
    public void WebhookSignatureRequiresOriginalBytesTimestampAndPartnerKey()
    {
        const string timestamp="1710000000123", key="mock-key", body="{ \"amount\": 12.30 }";
        var raw=Encoding.UTF8.GetBytes(body);
        var sig=Convert.ToBase64String(HMACSHA256.HashData(Encoding.UTF8.GetBytes(key),Encoding.UTF8.GetBytes(timestamp+body)));
        Assert.True(CashfreeWebhookController.Signed(raw,timestamp,sig,key));
        Assert.False(CashfreeWebhookController.Signed(raw,timestamp,sig,"incorrect"));
        Assert.False(CashfreeWebhookController.Signed(raw,timestamp+"1",sig,key));
        Assert.False(CashfreeWebhookController.Signed(Encoding.UTF8.GetBytes(body+" "),timestamp,sig,key));
    }

    [Fact]
    public void LegacyOutletKeepsRazorpayAndOnlyListedProvidersAreValid()
    {
        var settings=new OutletPaymentPolicy(1,false,true,false,false,false,false,true,"","");
        Assert.Equal("razorpay",settings.Gateway);
        Assert.True((settings with {Gateway="cashfree"}).Valid);
        Assert.False((settings with {Gateway="other"}).Valid);
        var request=new StartPayment(Guid.NewGuid(),1,100,"gateway","9999999999");
        Assert.True(request.ValidCashfreeDetails);
        Assert.False((request with {AmountMinor=99}).ValidCashfreeDetails);
        Assert.False((request with {CustomerPhone=null}).ValidCashfreeDetails);
    }
}
