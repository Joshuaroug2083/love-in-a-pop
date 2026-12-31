# Verify the original signer and derive every value the updater uses from the APK.
# Run after signing, then commit the APK, latest.json and both landing pages together.
[CmdletBinding()]
param(
    [string]$Apk,
    [string]$BuildTools = (Join-Path $env:ANDROID_HOME 'build-tools/36.0.0'),
    [switch]$Check
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$published = Join-Path $root 'downloads/Love-in-a-Pop.apk'
$manifest = Join-Path $root 'downloads/latest.json'
if (!$Apk) { $Apk = $published }
$Apk = (Resolve-Path -LiteralPath $Apk).Path
$links = @(Get-Content -LiteralPath (Join-Path $root '.well-known/assetlinks.json') -Raw | ConvertFrom-Json)
$target = $links[0].target
$windows = [Environment]::OSVersion.Platform -eq 'Win32NT'
$signer = Join-Path $BuildTools $(if ($windows) { 'apksigner.bat' } else { 'apksigner' })
$aapt = Join-Path $BuildTools $(if ($windows) { 'aapt.exe' } else { 'aapt' })
$cert = & $signer verify --print-certs $Apk
if ($LASTEXITCODE) { throw 'Android signature verification failed.' }
$expected = $target.sha256_cert_fingerprints[0].Replace(':','')
$signatures = @($cert | Where-Object { $_ -match '^Signer #\d+ certificate SHA-256 digest:' })
if ($signatures.Count -ne 1 -or ($signatures[0] -split ': ')[1] -ne $expected) { throw 'Unexpected signer.' }
$details = & $aapt dump badging $Apk
if ($LASTEXITCODE -or $details[0] -notmatch "^package: name='([^']+)' versionCode='([0-9]+)' versionName='([0-9]+\.[0-9]+\.[0-9]+)'") {
    throw 'Cannot identify the package and version.'
}
$release = [ordered]@{
    package = $Matches[1]
    versionCode = [int]$Matches[2]
    versionName = $Matches[3]
    bytes = (Get-Item -LiteralPath $Apk).Length
    sha256 = (Get-FileHash -LiteralPath $Apk -Algorithm SHA256).Hash.ToLowerInvariant()
}
if ($release.package -ne $target.package_name -or $release.bytes -gt 48MB) { throw 'Invalid package or size.' }
$build = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'build.gradle') -Raw
if (!$build.Contains("versionCode $($release.versionCode)") -or !$build.Contains("versionName '$($release.versionName)'")) {
    throw 'Build the current Android version before preparing the release.'
}
if (Test-Path -LiteralPath $manifest) {
    $old = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
    if ($release.versionCode -lt $old.versionCode -or
        ($old.sha256 -ne $release.sha256 -and ($release.versionCode -eq $old.versionCode -or
            ([version]$release.versionName -le [version]$old.versionName)))) {
        throw 'Increment both versionCode and versionName for each new APK.'
    }
}
$files = @{}
$files[$manifest] = ($release | ConvertTo-Json).Replace("`r`n","`n") + "`n"
foreach ($site in @('index.html','android/index.html')) {
    $path = Join-Path $root $site
    $html = [IO.File]::ReadAllText($path)
    if ($html -notmatch 'Love-in-a-Pop\.apk\?v=' -or $html -notmatch 'Version \d') { throw "Missing download link on $site" }
    $html = $html -replace 'Love-in-a-Pop\.apk\?v=\d+\.\d+\.\d+',("Love-in-a-Pop.apk?v=" + $release.versionName)
    $files[$path] = $html -replace 'Version \d+\.\d+\.\d+',("Version " + $release.versionName)
}
if ($Check) {
    if ((Get-FileHash -LiteralPath $published).Hash -ne $release.sha256) { throw 'Published APK differs.' }
    foreach ($path in $files.Keys) {
        if ([IO.File]::ReadAllText($path).Replace("`r`n","`n") -ne $files[$path].Replace("`r`n","`n")) {
            throw "Stale release metadata in $path"
        }
    }
} else {
    if ($Apk -ne $published) { Copy-Item -LiteralPath $Apk -Destination $published }
    foreach ($path in $files.Keys) {
        [IO.File]::WriteAllText($path, $files[$path], [Text.UTF8Encoding]::new($false))
    }
}
"Verified $($release.package) $($release.versionName) with the original signing certificate."
