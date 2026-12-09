<#
.SYNOPSIS
  Nagi Editor ローカルコード署名ヘルパースクリプト
.DESCRIPTION
  1) -CreateTestCert を指定すると、自分の PC でローカル検証するための自己署名証明書を作成し、
     CurrentUser の信頼されたルート証明書ストアへ登録して署名テストを行います。
     （※注意: 自己署名証明書は他人の PC の SmartScreen 警告を消すことはできません。
        配布用には docs/CODE_SIGNING.md の手順で SignPath / Azure Trusted Signing / 正規証明書を使用してください）
  2) -PfxPath と -PfxPassword を指定すると、正規のコード署名証明書 (.pfx) で署名と検証を行います。
#>
param(
    [string]$TargetExe = "$PSScriptRoot\..\src-tauri\target\release\nagi-editor.exe",
    [switch]$CreateTestCert,
    [string]$PfxPath = "",
    [string]$PfxPassword = ""
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $TargetExe)) {
    throw "対象ファイルが見つかりません: $TargetExe"
}

if ($CreateTestCert) {
    $subject = "CN=Nagi Editor Local Dev"
    $cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Subject -eq $subject } | Select-Object -First 1
    if (-not $cert) {
        Write-Host "テスト用自己署名コード署名証明書を作成しています..."
        $cert = New-SelfSignedCertificate `
            -Type CodeSigningCert `
            -Subject $subject `
            -CertStoreLocation "Cert:\CurrentUser\My" `
            -NotAfter (Get-Date).AddYears(3)

        $tmpCer = Join-Path $env:TEMP "nagi-local-dev.cer"
        Export-Certificate -Cert $cert -FilePath $tmpCer -Force | Out-Null
        Import-Certificate -FilePath $tmpCer -CertStoreLocation "Cert:\CurrentUser\Root" | Out-Null
        Import-Certificate -FilePath $tmpCer -CertStoreLocation "Cert:\CurrentUser\TrustedPublisher" | Out-Null
        Remove-Item $tmpCer -Force -ErrorAction SilentlyContinue
        Write-Host "証明書を CurrentUser\Root および TrustedPublisher へ登録しました。"
    }

    Set-AuthenticodeSignature -FilePath $TargetExe -Certificate $cert -HashAlgorithm SHA256 | Format-List
    Get-AuthenticodeSignature -FilePath $TargetExe | Format-List Status, StatusMessage, SignerCertificate
    exit 0
}

if ($PfxPath) {
    if (-not (Test-Path $PfxPath)) {
        throw "PFX ファイルが見つかりません: $PfxPath"
    }
    $signtool = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin" -Recurse -Filter "signtool.exe" -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -like "*\x64\signtool.exe" } |
        Sort-Object FullName -Descending |
        Select-Object -First 1 -ExpandProperty FullName
    if (-not $signtool) {
        throw "signtool.exe が見つかりません。Windows SDK をインストールしてください。"
    }
    & $signtool sign /f $PfxPath /p $PfxPassword /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /v $TargetExe
    if ($LASTEXITCODE -ne 0) { throw "signtool 署名に失敗しました" }
    & $signtool verify /pa /v $TargetExe
    exit $LASTEXITCODE
}

Write-Host "使い方:"
Write-Host "  ローカル検証（自己署名）: .\scripts\sign-local.ps1 -CreateTestCert"
Write-Host "  正規 PFX で署名       : .\scripts\sign-local.ps1 -PfxPath .\cert.pfx -PfxPassword 'パスワード'"
