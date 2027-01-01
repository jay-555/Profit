using HospitalityOS.Domain.Constants;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class RoleKeyTests
{
    [Fact]
    public void RoleKey_Accepts_A_Display_Name()
    {
        Assert.True(RoleKey.TryNormalize("Floor captain", out var key));
        Assert.Equal("floor_captain", key);
    }

    [Fact]
    public void RoleKey_Rejects_A_Key_That_Does_Not_Start_With_A_Letter()
    {
        Assert.False(RoleKey.TryNormalize("9abc", out _));
        Assert.False(RoleKey.TryNormalize("   ", out _));
    }
}
