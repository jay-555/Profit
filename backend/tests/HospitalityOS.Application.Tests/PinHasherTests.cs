using HospitalityOS.Api.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace HospitalityOS.Application.Tests;

internal static class Pins
{
    public static readonly string Fixture=new('f',32);
    public static PinHasher Hasher(string? secret="")=>new(new ConfigurationBuilder().AddInMemoryCollection(
        new Dictionary<string,string?>{["StaffPins:Secret"]=secret==""?Fixture:secret}).Build(),NullLogger<PinHasher>.Instance);
}

public sealed class PinHasherTests
{
    [Theory]
    [InlineData("0123")]
    [InlineData("482915")]
    public void Stores_argon2id_with_its_own_salt_and_checks_it(string pin)
    {
        var pins=Pins.Hasher();
        var stored=pins.Hash(pin);
        Assert.StartsWith("argon2id$",stored);
        Assert.Contains("m=19456,t=2,p=1",stored);
        Assert.DoesNotContain(pin+"$",stored);
        Assert.NotEqual(stored,pins.Hash(pin));
        Assert.Equal((true,false),pins.Verify(stored,pin));
        Assert.False(pins.Verify(stored,pin[..^1]+(pin[^1]=='9'?'8':'9')).Right);
    }

    [Fact]
    public void Earlier_pins_still_work_and_ask_to_be_stored_again()
    {
        var earlier=new PasswordHasher<string>().HashPassword("","482915");
        Assert.Equal((true,true),Pins.Hasher().Verify(earlier,"482915"));
        Assert.False(Pins.Hasher().Verify(earlier,"482916").Right);
    }

    [Fact]
    public void A_secret_added_later_upgrades_and_a_missing_or_changed_one_is_not_taken_for_a_wrong_pin()
    {
        var without=Pins.Hasher(null).Hash("4829");
        Assert.Equal((true,false),Pins.Hasher(null).Verify(without,"4829"));
        Assert.Equal((true,true),Pins.Hasher().Verify(without,"4829"));
        var with=Pins.Hasher().Hash("4829");
        Assert.Throws<PinSecretMismatchException>(()=>Pins.Hasher(null).Verify(with,"4829"));
        Assert.Throws<PinSecretMismatchException>(()=>Pins.Hasher(new string('g',32)).Verify(with,"4829"));
    }

    [Fact]
    public void A_short_secret_is_refused()=>Assert.Throws<InvalidOperationException>(()=>Pins.Hasher("too short"));

    /// <summary>Worked out with the reference Argon2 library, so stored PINs don't depend on the one used here.</summary>
    [Fact]
    public void The_stored_form_does_not_change_between_releases()=>
        Assert.True(Pins.Hasher(null).Verify("argon2id$-$m=19456,t=2,p=1$AAECAwQFBgcICQoLDA0ODw==$ubzMLoq+GzSBZKTs77sZZU69HZnA/Qss8tJaFHpG06Y=","4829").Right);
}
