param(
    [string]$BaseUrl = "https://localhost:5001/api",
    [string]$AccessToken = "",
    [string]$ValidTenantId = ""
)

$ErrorActionPreference = "Stop"

function Assert-StatusCode {
    param(
        [string]$Name,
        [string]$Url,
        [int]$ExpectedStatus,
        [hashtable]$Headers = @{}
    )

    try {
        $response = Invoke-WebRequest -Uri $Url -Method Get -Headers $Headers -UseBasicParsing
        $actual = [int]$response.StatusCode
    }
    catch [System.Net.WebException] {
        $actual = [int]$_.Exception.Response.StatusCode
    }

    if ($actual -eq $ExpectedStatus) {
        Write-Host "[PASS] $Name -> $actual" -ForegroundColor Green
    }
    else {
        Write-Host "[FAIL] $Name -> Expected $ExpectedStatus, got $actual" -ForegroundColor Red
        exit 1
    }
}

Write-Host "Running API Security Checks against $BaseUrl..." -ForegroundColor Cyan

# 1. Public health check
Assert-StatusCode -Name "GET /health (public)" -Url "$BaseUrl/health" -ExpectedStatus 200

# 2. Unauthenticated requests must be rejected with 401
Assert-StatusCode -Name "GET /auth/me (no token)" -Url "$BaseUrl/auth/me" -ExpectedStatus 401
Assert-StatusCode -Name "GET /tenants (no token)" -Url "$BaseUrl/tenants" -ExpectedStatus 401
Assert-StatusCode -Name "GET /tenants/current (no token)" -Url "$BaseUrl/tenants/current" -ExpectedStatus 401
Assert-StatusCode -Name "GET /tenants/current/members (no token)" -Url "$BaseUrl/tenants/current/members" -ExpectedStatus 401

if (-not [string]::IsNullOrWhiteSpace($AccessToken)) {
    $authHeaders = @{ Authorization = "Bearer $AccessToken" }

    # 3. Valid JWT succeeds on /auth/me and /tenants
    Assert-StatusCode -Name "GET /auth/me (valid JWT)" -Url "$BaseUrl/auth/me" -ExpectedStatus 200 -Headers $authHeaders
    Assert-StatusCode -Name "GET /tenants (valid JWT)" -Url "$BaseUrl/tenants" -ExpectedStatus 200 -Headers $authHeaders

    # 4. Malformed X-Tenant-Id must return 400
    $badTenantHeaders = @{ Authorization = "Bearer $AccessToken"; "X-Tenant-Id" = "not-a-uuid" }
    Assert-StatusCode -Name "GET /tenants/current (invalid X-Tenant-Id)" -Url "$BaseUrl/tenants/current" -ExpectedStatus 400 -Headers $badTenantHeaders

    # 5. Random non-member tenant UUID must return 403
    $randomTenantHeaders = @{ Authorization = "Bearer $AccessToken"; "X-Tenant-Id" = "00000000-0000-0000-0000-000000000001" }
    Assert-StatusCode -Name "GET /tenants/current (unauthorized tenant)" -Url "$BaseUrl/tenants/current" -ExpectedStatus 403 -Headers $randomTenantHeaders

    if (-not [string]::IsNullOrWhiteSpace($ValidTenantId)) {
        $validTenantHeaders = @{ Authorization = "Bearer $AccessToken"; "X-Tenant-Id" = $ValidTenantId }
        Assert-StatusCode -Name "GET /tenants/current (valid tenant)" -Url "$BaseUrl/tenants/current" -ExpectedStatus 200 -Headers $validTenantHeaders
    }
}
else {
    Write-Host "[INFO] Pass -AccessToken '<jwt>' and -ValidTenantId '<uuid>' to also verify authenticated & tenant-isolation checks." -ForegroundColor Yellow
}
