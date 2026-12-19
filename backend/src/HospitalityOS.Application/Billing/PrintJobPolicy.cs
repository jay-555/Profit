namespace HospitalityOS.Application.Billing;

public static class PrintJobPolicy
{
    public static string? Next(string? current, string outcome)
    {
        if (outcome is not ("printed" or "failed")) return null;
        if (current is null or "queued") return outcome;
        if (current == outcome) return current;
        if (current == "failed" && outcome == "printed") return "printed";
        return null;
    }
}
