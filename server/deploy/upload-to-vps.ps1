# Copies the project to the VPS (run on this Windows PC):  .\server\deploy\upload-to-vps.ps1 root@<vps-ip>
param([Parameter(Mandatory = $true)][string]$Target)
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$tmp = Join-Path $env:TEMP 'zv-task-hub-upload.tar'
if (Test-Path $tmp) { Remove-Item $tmp }
Push-Location $root
tar --exclude='server/node_modules' --exclude='server/data' --exclude='server/.env' --exclude='server/test/.tmp-*' -cf $tmp src server README.md
Pop-Location
scp $tmp "${Target}:/tmp/zv-task-hub-upload.tar"
ssh $Target "mkdir -p /opt/zv-task-hub && tar -xf /tmp/zv-task-hub-upload.tar -C /opt/zv-task-hub && rm /tmp/zv-task-hub-upload.tar && echo uploaded"
Remove-Item $tmp
