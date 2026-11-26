# 上架前替换 GitHub 用户名占位符
# 用法: .\scripts\setup-github.ps1 -Username your-github-name

param(
  [Parameter(Mandatory=$true)]
  [string]$Username
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
  $files = @('README.md', 'package.json')
  $count = 0
  foreach ($f in $files) {
    if (-not (Test-Path $f)) { continue }
    $c = [System.IO.File]::ReadAllText((Join-Path $root $f))
    if ($c -match 'YOUR_NAME') {
      $c = $c -replace 'YOUR_NAME', $Username
      [System.IO.File]::WriteAllText((Join-Path $root $f), $c, [System.Text.UTF8Encoding]::new($false))
      Write-Host "  OK $f"
      $count++
    }
  }
  Write-Host "共替换 $count 个文件，用户名：$Username"
  Write-Host ""
  Write-Host "下一步："
  Write-Host "  git add -A; git commit -m 'chore: 填入 GitHub 用户名'"
  Write-Host "  git remote add origin https://github.com/$Username/dsh-status-widget.git"
  Write-Host "  git push -u origin main"
  Write-Host "  git push origin plain"
} finally {
  Pop-Location
}
