$anon = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR3ZHFlYXB3ZXNyanN2ZW5id3ZrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQzODQyNjIsImV4cCI6MjEwOTk2MDI2Mn0.wDcBBv1sKD7uscDNtdW_cUuQWCKuVjzIif1uOzki-Bw"
$base = "https://dwdqeapwesrjsvenbwvk.supabase.co"
$login = Invoke-RestMethod -Method Post -Uri "$base/auth/v1/token?grant_type=password" -Headers @{ apikey = $anon; "Content-Type" = "application/json" } -Body (@{ email = "pqtest-f001@example.com"; password = "PqTest-pass-9921" } | ConvertTo-Json)
$h = @{ Authorization = "Bearer $($login.access_token)"; apikey = $anon; "Content-Type" = "application/json" }
function Call($o) { (Invoke-WebRequest -Method Post -Uri "$base/functions/v1/past-questions" -Headers $h -Body ($o | ConvertTo-Json -Compress) -TimeoutSec 90 -UseBasicParsing).Content | ConvertFrom-Json }
$meta = Call @{ action = "meta" }
foreach ($e in $meta.exams) {
  foreach ($s in $e.subjects) {
    $y = (Call @{ action = "years"; exam = $e.key; subject = $s.key }).years
    $yrs = ($y | ForEach-Object { $_.year } | Sort-Object)
    $tot = ($y | Measure-Object -Property count -Sum).Sum
    "{0,-10} {1,-30} years={2} ({3}-{4}) questions={5}" -f $e.key, $s.key, $yrs.Count, ($yrs | Select-Object -First 1), ($yrs | Select-Object -Last 1), $tot
  }
}
