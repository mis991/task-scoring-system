# ZV Task Hub - upload the code to Google with clasp, and publish the web app.
#
#   First time:   .\tools\deploy.ps1            -> login (browser) + creates "ZV Task Hub - Database" sheet + uploads code
#                 then in the script editor: run  setup  once (allow permissions)
#                 .\tools\deploy.ps1 -Deploy    -> publishes the web app, prints the app link
#   Every update: .\tools\deploy.ps1 -Deploy    -> uploads + updates the SAME app link (new version)
#
# Sign in as pc.zvsteels@gmail.com - that account owns the app and sends every email.
# Before the first run, turn ON "Google Apps Script API" at https://script.google.com/home/usersettings (signed in as pc.zvsteels).
param([switch]$Deploy)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Step($t) { Write-Host ''; Write-Host "== $t" -ForegroundColor Cyan }

if (-not (Get-Command clasp -ErrorAction SilentlyContinue)) {
  Step 'Installing clasp (Google''s official Apps Script command-line tool)'
  npm install -g @google/clasp@2.4.2
  if ($LASTEXITCODE -ne 0) { throw 'npm install failed.' }
}

if (-not (Test-Path (Join-Path $HOME '.clasprc.json'))) {
  Step 'Login: a browser window opens - choose pc.zvsteels@gmail.com and click Allow'
  clasp login
  if ($LASTEXITCODE -ne 0) { throw 'clasp login failed.' }
}

if (-not (Test-Path '.clasp.json')) {
  Step 'Creating the Google Sheet "ZV Task Hub - Database" with its script (pc.zvsteels Drive)'
  $manifest = Get-Content 'src\appsscript.json' -Raw
  $before = @(Get-ChildItem 'src' -File | ForEach-Object { $_.Name })
  clasp create --type sheets --title 'ZV Task Hub - Database' --rootDir src
  if ($LASTEXITCODE -ne 0) { throw 'clasp create failed. Is the Apps Script API turned ON? https://script.google.com/home/usersettings' }
  # clasp writes the empty project's files into src - keep OUR manifest, drop any blank starter file it added
  [IO.File]::WriteAllText((Join-Path $root 'src\appsscript.json'), $manifest)
  Get-ChildItem 'src' -File | Where-Object { $before -notcontains $_.Name -and $_.Extension -eq '.js' } | ForEach-Object { Remove-Item $_.FullName -Confirm:$false }
}

Step 'Uploading the code'
clasp push -f
if ($LASTEXITCODE -ne 0) { throw 'clasp push failed.' }

if (-not $Deploy) {
  Write-Host ''
  Write-Host 'Uploaded. FIRST TIME ONLY, now:' -ForegroundColor Green
  Write-Host '  1. clasp open        (opens the script editor in the browser)'
  Write-Host '  2. choose the function  setup  -> Run -> allow the permissions (as pc.zvsteels@gmail.com)'
  Write-Host '  3. .\tools\deploy.ps1 -Deploy'
  exit 0
}

Step 'Publishing the web app'
$idFile = Join-Path $root '.deployment-id'
$desc = 'Update ' + (Get-Date -Format 'yyyy-MM-dd HH:mm')
if (Test-Path $idFile) {
  $id = (Get-Content $idFile -Raw).Trim()
  clasp deploy -i $id -d $desc
  if ($LASTEXITCODE -ne 0) { throw 'clasp deploy failed.' }
} else {
  $out = (clasp deploy -d 'First release') | Out-String
  Write-Host $out
  if ($out -notmatch '-\s+(AKfy[\w-]+)\s+@') { throw 'Could not read the deployment ID from clasp output (see above).' }
  $id = $Matches[1]
  Set-Content -Path $idFile -Value $id -Encoding ascii
}
Write-Host ''
Write-Host 'App link (share inside the team only):' -ForegroundColor Green
Write-Host "  https://script.google.com/macros/s/$id/exec"
