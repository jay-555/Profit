using Npgsql;
namespace HospitalityOS.Api.Authorization;

/// <summary>
/// How long a PIN must be, and what happens after wrong ones. Waiters and kitchen staff type theirs many times a shift
/// and handle no money, so theirs is short; a short PIN is switched off sooner to make up for it.
/// </summary>
public static class PinPolicy
{
    public const int Short=4;
    public const int Long=6;
    public const string Format="^([0-9]{4}|[0-9]{6})$";

    /// <summary>The PIN length a base role needs. <see cref="Digits"/> also looks at a person's outlet roles.</summary>
    public static int DigitsFor(string role)=>role is "waiter" or "kitchen_staff"?Short:Long;

    /// <summary>
    /// The PIN length a person needs, for queries with tenant_members as m. A waiter who is a cashier or manager at any
    /// outlet, or holds a custom role there, needs the long one.
    /// </summary>
    public const string Digits="""
        (CASE WHEN m.role IN ('waiter','kitchen_staff') AND NOT EXISTS (
            SELECT FROM public.staff_outlet_assignments held
            LEFT JOIN public.tenant_roles r ON r.tenant_id=held.tenant_id AND r.id=held.role_id
            WHERE held.tenant_id=m.tenant_id AND held.member_id=m.id AND held.role_id IS NOT NULL
              AND (r.role_key IS NULL OR r.role_key NOT IN ('waiter','kitchen_staff'))) THEN 4 ELSE 6 END)
        """;

    /// <summary>
    /// Stored in place of a hash while someone still has to choose their first PIN. No PIN matches it; only their one-time
    /// setup code lets them in, and then they choose one.
    /// </summary>
    public const string NotChosen="";

    /// <summary>How long a setup code works. Whoever has it can choose the person's PIN, so it is short.</summary>
    public const string SetupCodeLife="interval '1 hour'";

    /// <summary>
    /// Whether a base role gets a temporary PIN besides the setup code. A manager's PIN approves things at the till, so a
    /// setup code that reached the wrong person must not be enough. <see cref="NeedsTemporary"/> also looks at extra rights.
    /// </summary>
    public static bool NeedsTemporaryFor(string role)=>role is "manager";

    /// <summary>The same for a person, for queries with tenant_members as m: anyone with a manager's or custom role, or extra rights.</summary>
    public const string NeedsTemporary="""
        (m.role NOT IN ('waiter','cashier','kitchen_staff','accountant') OR EXISTS (
            SELECT FROM public.staff_outlet_assignments held
            LEFT JOIN public.tenant_roles r ON r.tenant_id=held.tenant_id AND r.id=held.role_id
            WHERE held.tenant_id=m.tenant_id AND held.member_id=m.id AND held.role_id IS NOT NULL
              AND (r.role_key IS NULL OR r.role_key NOT IN ('waiter','cashier','kitchen_staff','accountant')))
          OR EXISTS (SELECT FROM public.tenant_permission_overrides g
            WHERE g.member_id=m.id AND g.allowed AND (g.expires_at IS NULL OR g.expires_at>now())))
        """;

    /// <summary>Whole minutes until a person may try again: 0 when not locked, -1 when someone has to unlock them.</summary>
    public const string LockMinutes="""
        (CASE WHEN p.locked_until='infinity' THEN -1 WHEN p.locked_until>now()
            THEN ceil(extract(epoch FROM p.locked_until-now())/60)::int ELSE 0 END)
        """;

    /// <summary>
    /// Counts a wrong PIN since the last right one. Five lock for 15 minutes. A 4-digit PIN stops at ten; a 6-digit one is
    /// locked for an hour at ten and stops at fifteen. A stopped PIN needs someone to unlock it.
    /// </summary>
    private const string CountFailure=$"""
        UPDATE hospitality_private.staff_pin p SET failures=p.failures+1,locked_until=CASE
            WHEN p.failures+1>=CASE WHEN p.pin_length=4 THEN 10 ELSE 15 END THEN 'infinity'::timestamptz
            WHEN p.failures+1=10 THEN now()+interval '1 hour'
            WHEN p.failures+1=5 THEN now()+interval '15 minutes' END
        WHERE p.member_id=@member RETURNING {LockMinutes},5-p.failures%5
        """;

    /// <summary>Counts a wrong PIN, puts it in the history with any lock it caused, and says what to tell the person.</summary>
    internal static async Task<string> WrongAsync(NpgsqlCommand cmd,Guid member,string method,string device,Guid? outlet,CancellationToken ct)
    {
        cmd.CommandText=CountFailure;
        int minutes,left;
        await using(var r=await cmd.ExecuteReaderAsync(ct))
        {
            await r.ReadAsync(ct);
            minutes=r.GetInt32(0);left=r.GetInt32(1);
        }
        await SignInLog.AddAsync(cmd.Connection!,cmd.Transaction,member,"wrong_pin",method,device,outlet,ct);
        if(minutes==0)return left==1?"Wrong PIN. One more wrong try locks it.":$"Wrong PIN. {left} tries left.";
        await SignInLog.AddAsync(cmd.Connection!,cmd.Transaction,member,"locked",method,device,outlet,ct);
        return Locked(minutes);
    }

    public static string Locked(int minutes)=>minutes<0
        ?"This PIN is locked after too many wrong tries. Ask your manager or owner to unlock it."
        :$"Too many wrong tries. Try again in {minutes} minute{(minutes==1?"":"s")}, or ask your manager or owner to unlock it.";

    /// <summary>
    /// PINs someone at a shared till would try first: a few digits repeated (1111, 1212, 123123), a straight run up or
    /// down (1234, 654321, 890123) and doubled steps (1122, 112233).
    /// </summary>
    public static bool IsEasy(string pin)
    {
        if(pin.Length is not (Short or Long))return false;
        for(var period=1;period<=pin.Length/2;period++)
            if(Enumerable.Range(period,pin.Length-period).All(i=>pin[i]==pin[i-period]))return true;
        bool Run(int step)=>Enumerable.Range(1,pin.Length-1).All(i=>(pin[i]-pin[i-1]+10)%10==step);
        bool Doubled(int step)=>Enumerable.Range(1,pin.Length-1).All(i=>(pin[i]-pin[i-1]+10)%10==(i%2==0?step:0));
        return Run(1) || Run(9) || Doubled(1) || Doubled(9);
    }

    /// <summary>Why a PIN someone chose can't be used, or null. A longer PIN than needed is fine.</summary>
    public static string? Refuse(string? chosen,string? current,int digits)=>
        chosen is null?$"Choose your own {digits}-digit PIN."
        :chosen.Length<digits?$"Your PIN needs {digits} digits."
        :chosen==current?"Choose a PIN different from the one you have now."
        :IsEasy(chosen)?$"That PIN is too easy to guess. Avoid repeats like {(digits==Short?"1111":"111111")} and runs like {(digits==Short?"1234":"123456")}."
        :null;
}
