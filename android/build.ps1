$ErrorActionPreference = 'Stop'

$Root    = Split-Path -Parent $MyInvocation.MyCommand.Path
$Proj    = Split-Path -Parent $Root            # news-reader
$Sdk     = $env:ANDROID_HOME
if (-not $Sdk) { $Sdk = $env:ANDROID_SDK_ROOT }
if (-not $Sdk) { $Sdk = 'C:\Android\sdk' }

$BuildTools = (Get-ChildItem "$Sdk\build-tools" -Directory | Sort-Object Name -Descending | Select-Object -First 1).FullName
$Platform   = "$Sdk\platforms\android-35\android.jar"
if (-not (Test-Path $Platform)) {
    $Platform = (Get-ChildItem "$Sdk\platforms" -Directory | Sort-Object Name -Descending | Select-Object -First 1 | ForEach-Object { "$($_.FullName)\android.jar" })
}

$JavaHome = 'C:\Java\jdk-17'
if (-not (Test-Path "$JavaHome\bin\javac.exe")) { $JavaHome = Split-Path -Parent (Split-Path -Parent (Get-Command javac).Source) }

$Src      = "$Root\app\src\main\java"
$Assets   = "$Root\app\src\main\assets"
$Res      = "$Root\res"
$Manifest = "$Root\AndroidManifest.xml"
$Out      = "$Root\build"
$Keystore = "$Root\debug.keystore"
$Apk      = "$Root\..\app-release.apk"

Write-Host "== build-tools: $BuildTools"
Write-Host "== platform:   $Platform"
Write-Host "== java:       $JavaHome"

if (Test-Path $Out) { Remove-Item $Out -Recurse -Force }
New-Item -ItemType Directory -Path $Out | Out-Null
New-Item -ItemType Directory -Path "$Out\classes" | Out-Null
New-Item -ItemType Directory -Path "$Out\dex" | Out-Null

# --- 1. web assets -------------------------------------------------------
if (Test-Path $Assets) { Remove-Item $Assets -Recurse -Force }
New-Item -ItemType Directory -Path "$Assets\www" | Out-Null
Copy-Item "$Proj\public\*" "$Assets\www\" -Force
Write-Host "== assets copied"

# --- 2. resources + manifest --------------------------------------------
& "$BuildTools\aapt2.exe" compile --dir $Res -o "$Out\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

& "$BuildTools\aapt2.exe" link `
    -o "$Out\app-unsigned.apk" `
    -I $Platform `
    --manifest $Manifest `
    --java "$Out\gen" `
    --min-sdk-version 26 `
    --target-sdk-version 35 `
    --version-code 1 `
    --version-name 1.0 `
    "$Out\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

# --- 2b. add assets with forward-slash paths ---------------------------
$Stage = "$Out\stage"
New-Item -ItemType Directory -Path "$Stage\assets" | Out-Null
Copy-Item "$Assets\www" "$Stage\assets\www" -Recurse -Force
Push-Location $Stage
& "$JavaHome\bin\jar.exe" uf "$Out\app-unsigned.apk" -C "." "assets"
Pop-Location
if ($LASTEXITCODE -ne 0) { throw "adding assets failed" }

# --- 3. java -> dex ------------------------------------------------------
$sources = Get-ChildItem $Src -Recurse -Filter *.java | ForEach-Object { $_.FullName }
& "$JavaHome\bin\javac.exe" --release 11 -nowarn -encoding UTF-8 -classpath $Platform -d "$Out\classes" $sources
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

& "$JavaHome\bin\jar.exe" cf "$Out\app-classes.jar" -C "$Out\classes" .
if ($LASTEXITCODE -ne 0) { throw "jar failed" }

& "$BuildTools\d8.bat" --lib $Platform --min-api 26 --output "$Out\dex" "$Out\app-classes.jar"
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

# --- 4. put dex into apk -------------------------------------------------
Push-Location "$Out\dex"
& "$JavaHome\bin\jar.exe" uf "$Out\app-unsigned.apk" -C "." "classes.dex"
Pop-Location
if ($LASTEXITCODE -ne 0) { throw "adding classes.dex failed" }

# --- 5. align ------------------------------------------------------------
& "$BuildTools\zipalign.exe" -f -p 4 "$Out\app-unsigned.apk" "$Out\app-aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

# --- 6. sign -------------------------------------------------------------
if (-not (Test-Path $Keystore)) {
    & "$JavaHome\bin\keytool.exe" -genkeypair -v `
        -keystore $Keystore `
        -storepass android -keypass android `
        -alias androiddebugkey `
        -keyalg RSA -keysize 2048 -validity 10000 `
        -dname "CN=Android Debug,O=Android,C=US" | Out-Null
    Write-Host "== keystore created"
}

if (Test-Path $Apk) { Remove-Item $Apk -Force }
& "$BuildTools\apksigner.bat" sign `
    --ks $Keystore `
    --ks-pass pass:android `
    --key-pass pass:android `
    --ks-key-alias androiddebugkey `
    --out $Apk `
    "$Out\app-aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }

& "$BuildTools\apksigner.bat" verify --verbose $Apk
Write-Host ""
Write-Host "APK: $Apk"
Write-Host ("Size: {0:N0} bytes" -f (Get-Item $Apk).Length)
