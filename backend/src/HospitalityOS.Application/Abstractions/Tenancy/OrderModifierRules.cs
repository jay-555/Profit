namespace HospitalityOS.Application.Abstractions.Tenancy;
public sealed record ModifierGroupRule(Guid Id,int Minimum,int Maximum);
public sealed record ModifierOptionRule(Guid Id,Guid GroupId,bool Available);
public static class OrderModifierRules
{
    public const int MaxOptions=100;
    public static bool ValidIds(IReadOnlyList<Guid> ids) =>
        ids.Count<=MaxOptions && ids.All(id=>id!=Guid.Empty) && ids.Distinct().Count()==ids.Count;
    public static bool ValidSelection(IReadOnlyList<Guid> ids,IReadOnlyList<ModifierGroupRule> groups,IReadOnlyList<ModifierOptionRule> options)
    {
        if(!ValidIds(ids) || groups.Any(g=>g.Minimum<0 || g.Maximum<1 || g.Maximum<g.Minimum)
            || groups.Select(g=>g.Id).Distinct().Count()!=groups.Count
            || options.Select(o=>o.Id).Distinct().Count()!=options.Count) return false;
        var groupIds=groups.Select(g=>g.Id).ToHashSet();
        var selected=options.Where(o=>ids.Contains(o.Id)).ToArray();
        if(selected.Length!=ids.Count || selected.Any(o=>!o.Available || !groupIds.Contains(o.GroupId))) return false;
        return groups.All(g=>{var count=selected.Count(o=>o.GroupId==g.Id);return count>=g.Minimum && count<=g.Maximum;});
    }
}
