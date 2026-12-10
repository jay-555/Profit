namespace HospitalityOS.Domain.Constants;

public static class RoleKey
{
    public static bool TryNormalize(string? value, out string key)
    {
        key = string.Empty;
        if (string.IsNullOrWhiteSpace(value))
        {
            return false;
        }

        var chars = new List<char>();
        foreach (var character in value.Trim().ToLowerInvariant())
        {
            if (character is (>= 'a' and <= 'z') or (>= '0' and <= '9'))
            {
                chars.Add(character);
            }
            else if (char.IsWhiteSpace(character) || character is '-' or '/' or '_')
            {
                if (chars.Count > 0 && chars[^1] != '_') chars.Add('_');
            }
            else return false;
        }

        while (chars.Count > 0 && chars[^1] == '_')
        {
            chars.RemoveAt(chars.Count - 1);
        }

        key = new string(chars.ToArray());
        return key.Length is > 0 and <= 40 && key[0] is >= 'a' and <= 'z' &&
            key.All(character => character is (>= 'a' and <= 'z') or (>= '0' and <= '9') or '_');
    }
}
