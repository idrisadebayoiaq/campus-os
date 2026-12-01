param([string]$Json, [string]$Out = "")
$anon = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR3ZHFlYXB3ZXNyanN2ZW5id3ZrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQzODQyNjIsImV4cCI6MjEwOTk2MDI2Mn0.wDcBBv1sKD7uscDNtdW_cUuQWCKuVjzIif1uOzki-Bw"
$base = "https://dwdqeapwesrjsvenbwvk.supabase.co"
$login = Invoke-RestMethod -Method Post -Uri "$base/auth/v1/token?grant_type=password" -Headers @{ apikey = $anon; "Content-Type" = "application/json" } -Body (@{ email = "pqtest-f001@example.com"; password = "PqTest-pass-9921" } | ConvertTo-Json)
$h = @{ Authorization = "Bearer $($login.access_token)"; apikey = $anon; "Content-Type" = "application/json" }
try {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $r = Invoke-WebRequest -Method Post -Uri "$base/functions/v1/past-questions" -Headers $h -Body $Json -TimeoutSec 90 -UseBasicParsing
  $sw.Stop()
  "HTTP $($r.StatusCode) in $($sw.ElapsedMilliseconds) ms"
  if ($Out) { $r.Content | Set-Content -Path $Out -Encoding UTF8 } else { $r.Content }
} catch {
  "ERR " + $_.Exception.Message
  if ($_.ErrorDetails) { $_.ErrorDetails.Message }
}
