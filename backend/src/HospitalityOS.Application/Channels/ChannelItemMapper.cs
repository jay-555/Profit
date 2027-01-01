namespace HospitalityOS.Application.Channels;

public sealed record ChannelMenuDish(Guid Id, string Name, string? ShortCode);

/// <summary>Maps an aggregator line to one menu dish by saved map, short code, then exact name.</summary>
public static class ChannelItemMapper
{
    public static Guid? Match(string externalName, string? externalCode, IReadOnlyList<ChannelMenuDish> menu, Guid? savedMap)
    {
        if (savedMap is Guid mapped && menu.Any(d => d.Id == mapped)) return mapped;
        var code = externalCode?.Trim();
        if (!string.IsNullOrEmpty(code))
        {
            var byCode = menu.Where(d => string.Equals(d.ShortCode?.Trim(), code, StringComparison.OrdinalIgnoreCase)).ToArray();
            if (byCode.Length == 1) return byCode[0].Id;
        }
        var name = externalName.Trim();
        var byName = menu.Where(d => string.Equals(d.Name.Trim(), name, StringComparison.OrdinalIgnoreCase)).ToArray();
        return byName.Length == 1 ? byName[0].Id : null;
    }
}
