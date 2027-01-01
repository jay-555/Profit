using System.Net.Http.Json;
using System.Net.Mail;
using System.Text.Json;
using HospitalityOS.Application.Employees;
using HospitalityOS.Infrastructure.Options;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;

namespace HospitalityOS.Infrastructure.Authentication;

public sealed class SupabaseEmployeeInvitationProvider(HttpClient http,IOptions<SupabaseOptions> options,IConfiguration config):IEmployeeInvitationProvider
{
    public async Task<InvitationDeliveryResult> SendAsync(InvitationDeliveryClaim claim,CancellationToken ct)
    {
        var settings=options.Value;
        if(!Uri.TryCreate(config["EmployeeInvitations:CallbackUrl"],UriKind.Absolute,out var callback) ||
            (callback.Scheme != Uri.UriSchemeHttps &&
             !(callback.IsLoopback && callback.Scheme == Uri.UriSchemeHttp && callback.Port == 4200)) || callback.AbsolutePath!="/staff/accept-invitation" ||
            callback.Query.Length!=0 || callback.Fragment.Length!=0 || callback.UserInfo.Length!=0)
            return new(InvitationDeliveryOutcome.Rejected);
        if(!MailAddress.TryCreate(claim.Email,out var address)||address.Address!=claim.Email)
            return new(InvitationDeliveryOutcome.Rejected);
        // Existing accounts get a plain application invitation, never a password reset or Auth mutation.
        // SMTP is explicitly configured on the server. No provider link/secret is stored or returned.
        if(claim.ExistingUserId is Guid existing)
        {
            var host=config["EmployeeInvitations:Smtp:Host"];
            var from=config["EmployeeInvitations:Smtp:From"];
            var username=config["EmployeeInvitations:Smtp:Username"];
            var password=config["EmployeeInvitations:Smtp:Password"];
            if(string.IsNullOrWhiteSpace(host)||string.IsNullOrWhiteSpace(username)||string.IsNullOrWhiteSpace(password)||
                !MailAddress.TryCreate(from,out var sender))return new(InvitationDeliveryOutcome.Rejected);
            using var smtp=new SmtpClient(host,587){EnableSsl=true,UseDefaultCredentials=false,Credentials=new System.Net.NetworkCredential(username,password)};
            using var message=new MailMessage(sender,address){Subject="BhookDesk employee invitation",Body="You have been invited to join a restaurant on BhookDesk. Sign in with your existing account and review the invitation. If you never set a password, use account recovery from the invitation page, then reopen this link: "+callback.AbsoluteUri+"?invitationId="+claim.Id.ToString("D")};
            try{await smtp.SendMailAsync(message,ct);return new(InvitationDeliveryOutcome.Sent,existing);}
            catch{return new(InvitationDeliveryOutcome.Uncertain);}
        }
        if(string.IsNullOrWhiteSpace(settings.ServiceRoleKey)||
            !Uri.TryCreate(settings.Url,UriKind.Absolute,out var auth)||auth.Scheme!=Uri.UriSchemeHttps||
            auth.UserInfo.Length!=0||auth.Query.Length!=0||auth.Fragment.Length!=0||auth.AbsolutePath!="/")
            return new(InvitationDeliveryOutcome.Rejected);
        var redirect=callback.AbsoluteUri+"?invitationId="+claim.Id.ToString("D");
        using var request=new HttpRequestMessage(HttpMethod.Post,settings.Url.TrimEnd('/')+"/auth/v1/invite?redirect_to="+Uri.EscapeDataString(redirect))
        {Content=JsonContent.Create(new {email=claim.Email})};
        request.Headers.Add("apikey",settings.ServiceRoleKey);
        if(settings.ServiceRoleKey.StartsWith("eyJ",StringComparison.Ordinal))
            request.Headers.Add("Authorization","Bearer "+settings.ServiceRoleKey);
        try
        {
            using var response=await http.SendAsync(request,ct);
            // Even a duplicate or 5xx may follow a prior side effect. Never auto-retry.
            if(!response.IsSuccessStatusCode)return new(InvitationDeliveryOutcome.Uncertain);
            using var json=JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct));
            if(!json.RootElement.TryGetProperty("id",out var id)||id.ValueKind!=JsonValueKind.String||
                !Guid.TryParse(id.GetString(),out var user)||user==Guid.Empty||
                !json.RootElement.TryGetProperty("email",out var email)||email.ValueKind!=JsonValueKind.String||
                !string.Equals(email.GetString(),claim.Email,StringComparison.OrdinalIgnoreCase))
                return new(InvitationDeliveryOutcome.Uncertain);
            return new(InvitationDeliveryOutcome.Sent,user);
        }
        catch{return new(InvitationDeliveryOutcome.Uncertain);}
    }
}
