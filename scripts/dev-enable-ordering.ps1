<#
  Switches on the ordering flow for local development only:
  orders, kitchen tickets, billing, payments, settlement and live updates.
  The settings go into .NET user-secrets on this computer, so nothing in the
  repository changes and hosted environments are not affected.

  Usage (from the repository root, in PowerShell):
    ./scripts/dev-enable-ordering.ps1              # ordering flow on
    ./scripts/dev-enable-ordering.ps1 -Takeaway    # also takeaway tokens (needs supabase/pending/takeaway_sessions.sql applied)
    ./scripts/dev-enable-ordering.ps1 -Off         # back to the repository defaults
  Restart the API afterwards.
#>
param([switch]$Takeaway, [switch]$Off)
$ErrorActionPreference = 'Stop'
$project = Join-Path $PSScriptRoot '..\backend\src\HospitalityOS.Api'

$flags = @(
  'Orders:Enabled', 'Kot:Enabled',
  'Billing:Enabled', 'Billing:IssuanceEnabled', 'Billing:PaymentsEnabled', 'Billing:SettlementEnabled',
  'Billing:SessionCheckoutEnabled', 'Billing:SessionEstimatesEnabled', 'Billing:SessionRequestsEnabled', 'Billing:SessionSettlementEnabled',
  'Realtime:LiveTablesEnabled', 'Realtime:OrdersEnabled', 'Realtime:KotEnabled'
)
if ($Takeaway -or $Off) { $flags += 'Takeaway:Enabled' }

foreach ($flag in $flags) {
  if ($Off) { dotnet user-secrets remove $flag --project $project | Out-Null }
  else { dotnet user-secrets set $flag true --project $project | Out-Null }
}
if ($Off) { Write-Host 'Ordering flags removed. Restart the API.' }
else { Write-Host "Switched on: $($flags -join ', '). Restart the API." }
