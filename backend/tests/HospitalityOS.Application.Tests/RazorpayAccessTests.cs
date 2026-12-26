using System.Net;
using System.Security.Cryptography;
using System.Text;
using HospitalityOS.Api.Controllers;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Xunit;

public class RazorpayAccessTests
{
    private static readonly Guid Tenant=Guid.NewGuid();
    private const string TestId="rzp_test_Synthetic123";
    private const string Secret="synthetic-fixture";
    private static IConfigurationRoot Settings() => new ConfigurationBuilder().AddInMemoryCollection(
        new Dictionary<string,string?> {
            ["Razorpay:Enabled"]="true", ["Razorpay:AuthType"]="ApiKey", ["Razorpay:Mode"]="test",
            ["Razorpay:TestTenantId"]=Tenant.ToString(),["Razorpay:KeyId"]=TestId,["Razorpay:KeySecret"]=Secret
        }).Build();

    [Theory]
    [InlineData("Mode","live")]
    [InlineData("Enabled","false")]
    [InlineData("TestTenantId","")]
    [InlineData("KeyId","rzp_live_Synthetic123")]
    [InlineData("KeyId","rzp_test_oauth_123")]
    [InlineData("AuthType","invalid")]
    [InlineData("KeySecret","")]
    public void FailsClosed(string field,string value)
    {
        var cfg=Settings();
        cfg["Razorpay:"+field]=value;
        var access=new RazorpayAccess(cfg,new Host());
        Assert.Null(access.Mode);
        Assert.False(access.Allows(Tenant));
    }

    [Fact]
    public void TestKeysAreDevelopmentOnly()
    {
        Assert.Null(new RazorpayAccess(Settings(),new Host {EnvironmentName="Production"}).Mode);
    }

    [Fact]
    public async Task ChecksOnlyTheBoundAccountWithoutWebhooks()
    {
        var cfg=Settings();
        var access=new RazorpayAccess(cfg,new Host());
        Assert.Equal("test",access.Mode);
        Assert.True(access.Direct);
        Assert.DoesNotContain(TestId,access.Fingerprint!);
        var transport=new FakeTransport();
        var client=new RazorpayClient(cfg,transport,new EphemeralDataProtectionProvider(),new BillingRepository(cfg),access);
        Assert.False(await client.VerifyTestAccountAsync(Guid.NewGuid(),default));
        Assert.Equal(0,transport.Count);
        Assert.True(await client.VerifyTestAccountAsync(Tenant,default));
        Assert.Equal(1,transport.Count);
        var hook=new PaymentWebhookController(cfg,client);
        Assert.IsType<Microsoft.AspNetCore.Mvc.NotFoundResult>(await hook.Receive(default));
    }

    [Fact]
    public void DirectSignatureUsesKeySecretAndStoredOrder()
    {
        var cfg=Settings();
        cfg["Razorpay:ClientSecret"]="other";
        var access=new RazorpayAccess(cfg,new Host());
        var signature=Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(Secret),Encoding.UTF8.GetBytes("order_1|pay_1")));
        Assert.True(access.ValidSignature("order_1","pay_1",signature));
        Assert.False(access.ValidSignature("order_2","pay_1",signature));
        Assert.False(access.ValidSignature("order_1","pay_2",signature));
    }

    [Fact]
    public void ExistingOAuthStillRequiresWebhooksAndUsesBearer()
    {
        var cfg=Settings();
        cfg["Razorpay:AuthType"]=null;
        cfg["Razorpay:ClientId"]="client";
        cfg["Razorpay:ClientSecret"]="secret";
        cfg["Razorpay:RedirectUri"]="https://example.org";
        Assert.Null(new RazorpayAccess(cfg,new Host()).Mode);
        cfg["Razorpay:WebhookSecret"]="webhook";
        var access=new RazorpayAccess(cfg,new Host());
        Assert.False(access.Direct);
        Assert.True(access.Allows(Guid.NewGuid()));
        Assert.Equal("Bearer token",access.Authorization(new("token","refresh","public","merchant",DateTimeOffset.MaxValue)).ToString());
    }

    private sealed class Host : IHostEnvironment
    {
        public string EnvironmentName {get;set;}="Development";
        public string ApplicationName {get;set;}="Tests";
        public string ContentRootPath {get;set;}="";
        public IFileProvider ContentRootFileProvider {get;set;}=new NullFileProvider();
    }

    private sealed class FakeTransport : HttpMessageHandler,IHttpClientFactory
    {
        public int Count {get;private set;}
        public HttpClient CreateClient(string name)=>new(this,false);
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
        {
            Count++;
            Assert.Equal(HttpMethod.Get,request.Method);
            Assert.Equal("https://api.razorpay.com/v1/orders?count=1",request.RequestUri!.ToString());
            Assert.Equal("Basic",request.Headers.Authorization!.Scheme);
            Assert.Equal(Convert.ToBase64String(Encoding.UTF8.GetBytes(TestId+":"+Secret)),request.Headers.Authorization.Parameter);
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK){
                Content=new StringContent("{\"items\":[]}",Encoding.UTF8,"application/json")
            });
        }
    }
}
