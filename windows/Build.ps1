param(
    [ValidateSet("Release","LocalTest","LiveTest")][string] $Mode = "Release",
    [string] $Wix = "wix"
)
$ErrorActionPreference = "Stop"
Push-Location $PSScriptRoot
try {
    $version = "1.0.3719.77"
    $pkg = "microsoft.web.webview2"
    $sdk = Join-Path $env:USERPROFILE ".nuget\packages\$pkg\$version"
    if (!(Test-Path "$sdk\lib\net462\Microsoft.Web.WebView2.Core.dll")) {
        $sdk = Join-Path $PSScriptRoot "build\$version"
        New-Item -ItemType Directory -Force -Path $sdk | Out-Null
        $zip = "$sdk\WebView.zip"
        Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/$pkg/$version/$pkg.$version.nupkg" -OutFile $zip
        if ((Get-FileHash $zip).Hash -ne "2F6BE3A10A1A8D6D1FDE986AF4131DAB344F8181FFFE75590824E0F4B037ED73") {
            throw "Unexpected WebView2 package"
        }
        Expand-Archive $zip -DestinationPath $sdk -Force
    }
    $out = if ($Mode -eq "Release") { "bin" } else { "build\$Mode" }
    New-Item $out -ItemType Directory -Force | Out-Null
    $core = "Microsoft.Web.WebView2.Core.dll"
    $forms = "Microsoft.Web.WebView2.WinForms.dll"
    Copy-Item "$sdk\lib\net462\$core","$sdk\lib\net462\$forms","$sdk\build\native\x64\WebView2Loader.dll","$sdk\LICENSE.txt","$sdk\NOTICE.txt" -Destination $out
    $options = @("/target:winexe")
    if ($Mode -ne "Release") {
        $flag = if ($Mode -eq "LocalTest") { "LOCAL_TEST" } else { "LIVE_TEST" }
        $options = @("/target:exe","/define:$flag","..\tests\Windows.cs")
    }
    $tones = Get-ChildItem '..\alerts\raw\message_*.wav' | ForEach-Object { "/resource:$($_.FullName),$($_.Name)" }
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize+ /platform:x64 /codepage:65001 /win32icon:heart.ico /win32manifest:App.manifest "/out:$out\LoveInAPop.exe" "/r:$out\$core" "/r:$out\$forms" /r:System.Net.Http.dll /r:System.Web.Extensions.dll /r:System.Security.dll @options @tones App.cs Account.cs Inbox.cs ChatTray.cs
    if ($LASTEXITCODE) { throw "Windows compilation failed" }
    if ($Mode -ne "Release") {
        & ".\$out\LoveInAPop.exe"
        if ($LASTEXITCODE) { throw "$Mode failed" }
        return
    }
    & $Wix build Package.wxs -arch x64 -intermediateFolder bin -pdbtype none -out ..\downloads\Love-in-a-Pop.msi
    if ($LASTEXITCODE) { throw "Windows installer build failed" }
    Get-FileHash ..\downloads\Love-in-a-Pop.msi
}
finally { Pop-Location }
