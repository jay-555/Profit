using System.Net;
using System.Text;
using System.Text.Json;
using HospitalityOS.Application.Employees;
using HospitalityOS.Infrastructure.Authentication;
using HospitalityOS.Infrastructure.Options;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class SupabaseEmployeeInvitationProviderTests
{
    private static readonly Guid Invite=Guid.Parse("12345678-1234-4234-8234-123456789abc");
    private static readonly Guid User=Guid.Parse("12345678-1234-4234-8234-123456789def");
    private const string Email="employee@example.invalid";
    private const string Callback="https://app.example.invalid/staff/accept-invitation";
    private sealed class Handler(Func<HttpRequestMessage,CancellationToken,Task<HttpResponseMessage>> send):HttpMessageHandler
    {
        public int Calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
        {Calls++;return send(request,ct);}
    }
    private static SupabaseEmployeeInvitationProvider Provider(HttpClient http,string callback=Callback,string key="sb_secret_fixture_only",string url="https://project.example.invalid")
        =>new(http,Options.Create(new SupabaseOptions{Url=url,ServiceRoleKey=key}),new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{["EmployeeInvitations:CallbackUrl"]=callback}).Build());

    [Theory]
    [InlineData("sb_secret_fixture_only",false)]
    [InlineData("eyJfixture-only",true)]
    public async Task NewAccountRequestIsScopedAndUsesServerCredentials(string key,bool legacy)
    {
        using var handler=new Handler(async(request,ct)=>{
            Assert.Equal(HttpMethod.Post,request.Method);
            Assert.Equal("/auth/v1/invite",request.RequestUri!.AbsolutePath);
            Assert.Equal(Callback+"?invitationId="+Invite,Uri.UnescapeDataString(request.RequestUri.Query.Substring("?redirect_to=".Length)));
            Assert.Equal(key,Assert.Single(request.Headers.GetValues("apikey")));
            Assert.Equal(legacy,request.Headers.Contains("Authorization"));
            if(legacy)Assert.Equal("Bearer "+key,Assert.Single(request.Headers.GetValues("Authorization")));
            using var body=JsonDocument.Parse(await request.Content!.ReadAsStringAsync(ct));
            Assert.Equal(Email,body.RootElement.GetProperty("email").GetString());
            Assert.Single(body.RootElement.EnumerateObject());
            return new HttpResponseMessage(HttpStatusCode.OK){Content=new StringContent(JsonSerializer.Serialize(new{id=User,email=Email}),Encoding.UTF8,"application/json")};
        });
        using var http=new HttpClient(handler);
        var result=await Provider(http,key:key).SendAsync(new(Invite,Email,1,null),default);
        Assert.Equal(new InvitationDeliveryResult(InvitationDeliveryOutcome.Sent,User),result);
        Assert.Equal(1,handler.Calls);
    }

    [Theory]
    [InlineData("http://app.example.invalid/staff/accept-invitation","sb_secret_fixture_only","https://project.example.invalid")]
    [InlineData("https://app.example.invalid/staff/accept-invitation?next=other","sb_secret_fixture_only","https://project.example.invalid")]
    [InlineData("https://app.example.invalid/staff/accept-invitation#fragment","sb_secret_fixture_only","https://project.example.invalid")]
    [InlineData("https://app.example.invalid/other","sb_secret_fixture_only","https://project.example.invalid")]
    [InlineData(Callback,"","https://project.example.invalid")]
    [InlineData(Callback,"sb_secret_fixture_only","http://project.example.invalid")]
    [InlineData(Callback,"sb_secret_fixture_only","https://project.example.invalid/other")]
    public async Task InvalidConfigurationNeverContactsProvider(string callback,string key,string url)
    {
        using var handler=new Handler((_,_)=>throw new InvalidOperationException("No network allowed"));
        using var http=new HttpClient(handler);
        var result=await Provider(http,callback,key,url).SendAsync(new(Invite,Email,1,null),default);
        Assert.Equal(InvitationDeliveryOutcome.Rejected,result.Outcome);
        Assert.Equal(0,handler.Calls);
    }

    [Theory]
    [InlineData(400,"{}")]
    [InlineData(429,"{}")]
    [InlineData(500,"{}")]
    [InlineData(302,"{}")]
    [InlineData(200,"invalid json")]
    [InlineData(200,"{}")]
    [InlineData(200,"{\"id\":\"12345678-1234-4234-8234-123456789def\",\"email\":\"different@example.invalid\"}")]
    public async Task AmbiguousProviderResponsesAreNeverRetried(int code,string body)
    {
        using var handler=new Handler((_,_)=>Task.FromResult(new HttpResponseMessage((HttpStatusCode)code){Content=new StringContent(body)}));
        using var http=new HttpClient(handler);
        var result=await Provider(http).SendAsync(new(Invite,Email,1,null),default);
        Assert.Equal(InvitationDeliveryOutcome.Uncertain,result.Outcome);
        Assert.Null(result.UserId);
        Assert.Equal(1,handler.Calls);
    }

    [Fact]
    public async Task ExistingAccountWithoutSmtpConfigurationDoesNotMutateAuth()
    {
        using var handler=new Handler((_,_)=>throw new InvalidOperationException("No network allowed"));
        using var http=new HttpClient(handler);
        var result=await Provider(http).SendAsync(new(Invite,Email,1,User),default);
        Assert.Equal(InvitationDeliveryOutcome.Rejected,result.Outcome);
        Assert.Equal(0,handler.Calls);
    }

    [Fact]
    public async Task TransportFailureIsUncertainAndNotRetried()
    {
        using var handler=new Handler((_,_)=>throw new HttpRequestException("fixture transport failure"));
        using var http=new HttpClient(handler);
        var result=await Provider(http).SendAsync(new(Invite,Email,1,null),default);
        Assert.Equal(InvitationDeliveryOutcome.Uncertain,result.Outcome);
        Assert.Equal(1,handler.Calls);
    }
}
