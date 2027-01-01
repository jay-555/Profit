using HospitalityOS.Application.Channels;
using Xunit;

public sealed class ChannelItemMapperTests
{
    private static readonly Guid Paneer = Guid.Parse("70000000-0000-0000-0000-000000000001");
    private static readonly ChannelMenuDish[] Menu = [new(Paneer, "Paneer", "PN")];

    [Fact]
    public void MatchesShortCodeThenExactName()
    {
        Assert.Equal(Paneer, ChannelItemMapper.Match("Something else", "pn", Menu, null));
        Assert.Equal(Paneer, ChannelItemMapper.Match("paneer", null, Menu, null));
    }

    [Fact]
    public void LeavesUnknownItemsUnmapped()
    {
        Assert.Null(ChannelItemMapper.Match("Chef special", null, Menu, null));
    }

    [Fact]
    public void PrefersASavedOutletMap()
    {
        Assert.Equal(Paneer, ChannelItemMapper.Match("Chef special", null, Menu, Paneer));
    }
}
