param([string]$Path, [string]$Params = "{}", [int]$Max = 3000)
$anon = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR3ZHFlYXB3ZXNyanN2ZW5id3ZrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQzODQyNjIsImV4cCI6MjEwOTk2MDI2Mn0.wDcBBv1sKD7uscDNtdW_cUuQWCKuVjzIif1uOzki-Bw"
$body = @{ action = "probe"; path = $Path; params = ($Params | ConvertFrom-Json); max = $Max } | ConvertTo-Json -Depth 5 -Compress
$h = @{ Authorization = "Bearer $anon"; apikey = $anon; "x-pq-token" = "pqdiag-7c1e4b9a2f5d4e6c8a3b"; "Content-Type" = "application/json" }
try {
  $r = Invoke-RestMethod -Method Post -Uri "https://dwdqeapwesrjsvenbwvk.supabase.co/functions/v1/past-questions" -Headers $h -Body $body -TimeoutSec 60
  $r.status
  ($r.headers | ConvertTo-Json -Compress)
  $r.body
} catch { "ERR " + $_.Exception.Message; if ($_.ErrorDetails) { $_.ErrorDetails.Message } }
