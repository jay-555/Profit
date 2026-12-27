namespace HospitalityOS.Application.DTOs.Admin;

/// <summary>One restaurant admin, what they can do now, and the Super Admin's past changes, newest first.</summary>
public sealed record AdminAccessDto(
    RegisteredAdminDto Admin,
    bool OnlyActiveOwner,
    IReadOnlyList<AdminAccessChangeDto> History);

public sealed record AdminAccessChangeDto(
    DateTimeOffset At,
    string? ChangedBy,
    IReadOnlyList<string> TurnedOn,
    IReadOnlyList<string> TurnedOff,
    string? Reason);

public sealed record AdminAccessResult(
    bool Succeeded,
    int StatusCode,
    string? ErrorMessage = null,
    AdminAccessDto? Access = null);
