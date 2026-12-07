$ErrorActionPreference = "Stop"

$Root = $PSScriptRoot
$Sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "C:\Android\sdk" }
$BuildTools = Join-Path $Sdk "build-tools\35.0.0"
$PlatformJar = Join-Path $Sdk "platforms\android-35\android.jar"

$Aapt2 = Join-Path $BuildTools "aapt2.exe"
$D8 = Join-Path $BuildTools "d8.bat"
$ZipAlign = Join-Path $BuildTools "zipalign.exe"
$ApkSigner = Join-Path $BuildTools "apksigner.bat"

$AndroidDir = Join-Path $Root "android"
$AssetsWww = Join-Path $AndroidDir "assets\www"
$BuildDir = Join-Path $AndroidDir "build"
$GenDir = Join-Path $BuildDir "gen"
$ObjDir = Join-Path $BuildDir "obj"
$DexDir = Join-Path $BuildDir "dex"
$DistDir = Join-Path $Root "dist"
$OtaDistDir = Join-Path $DistDir "ota"
$OtaDistWww = Join-Path $OtaDistDir "www"
$Keystore = Join-Path $AndroidDir "debug.keystore"

$WebVersion = if ($env:WEB_VERSION) { [int64]$env:WEB_VERSION } else { [int64][DateTimeOffset]::UtcNow.ToUnixTimeSeconds() }
$DefaultOtaUrl = if ($env:OTA_MANIFEST_URL) { $env:OTA_MANIFEST_URL } else { "https://raw.githubusercontent.com/Bebrazui/Lenta/main/dist/ota/manifest.json" }

if (Test-Path $BuildDir) { Remove-Item $BuildDir -Recurse -Force }
if (Test-Path $AssetsWww) { Remove-Item $AssetsWww -Recurse -Force }
if (Test-Path $OtaDistDir) { Remove-Item $OtaDistDir -Recurse -Force }
New-Item -ItemType Directory -Path $AssetsWww, $GenDir, $ObjDir, $DexDir, $DistDir, $OtaDistWww -Force | Out-Null

# 1. Copy web assets and export catalog.json + ota-meta.json
Copy-Item -Path (Join-Path $Root "public\*") -Destination $AssetsWww -Recurse -Force
Push-Location $Root
try {
    @'
const fs = require('fs');
const c = require('./catalog');
const webVersion = Number(process.argv[2]);
const defaultOtaUrl = process.argv[3] || '';
fs.writeFileSync('android/assets/www/catalog.json', JSON.stringify({ topics: c.TOPICS, sources: c.CATALOG_SOURCES }, null, 2));
fs.writeFileSync('android/assets/www/ota-meta.json', JSON.stringify({ webVersion, defaultOtaUrl }, null, 2));
'@ | node - "$WebVersion" "$DefaultOtaUrl"
    if ($LASTEXITCODE -ne 0) { throw "export catalog/meta failed" }
} finally {
    Pop-Location
}

# 2. Compile & link Android resources
$ResZip = Join-Path $BuildDir "res.zip"
$RawApk = Join-Path $BuildDir "raw.apk"
& $Aapt2 compile --dir (Join-Path $AndroidDir "res") -o $ResZip
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

& $Aapt2 link -o $RawApk -I $PlatformJar --manifest (Join-Path $AndroidDir "AndroidManifest.xml") --java $GenDir $ResZip --auto-add-overlay
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

# 3. Compile Java sources
$JavaFiles = @(Get-ChildItem -Path $GenDir, (Join-Path $AndroidDir "src") -Recurse -Filter "*.java" | ForEach-Object { $_.FullName })
& javac -encoding UTF-8 --release 11 -cp $PlatformJar -d $ObjDir $JavaFiles
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

# 4. Build DEX
$ClassFiles = @(Get-ChildItem -Path $ObjDir -Recurse -Filter "*.class" | ForEach-Object { $_.FullName })
& $D8 --lib $PlatformJar --min-api 26 --output $DexDir $ClassFiles
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

# 5. Add assets (with forward-slash ZIP paths via jar) and classes.dex
$WithDexApk = Join-Path $BuildDir "with-dex.apk"
$StageDir = Join-Path $BuildDir "stage"
$StageAssetsWww = Join-Path $StageDir "assets\www"
New-Item -ItemType Directory -Path $StageAssetsWww -Force | Out-Null
Copy-Item -Path (Join-Path $AssetsWww "*") -Destination $StageAssetsWww -Recurse -Force
Copy-Item -Path $RawApk -Destination $WithDexApk -Force
Push-Location $StageDir
try {
    & jar uf $WithDexApk -C "." "assets"
    if ($LASTEXITCODE -ne 0) { throw "adding assets failed" }
} finally {
    Pop-Location
}
& jar uf $WithDexApk -C $DexDir "classes.dex"
if ($LASTEXITCODE -ne 0) { throw "injecting classes.dex failed" }

# 6. Align and sign APK
$AlignedApk = Join-Path $BuildDir "aligned.apk"
$OutApk = Join-Path $DistDir "Lenta.apk"
& $ZipAlign -f -p 4 $WithDexApk $AlignedApk
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

if (-not (Test-Path $Keystore)) {
    & keytool -genkeypair -v -keystore $Keystore -storepass android -alias androiddebugkey -keypass android -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Lenta,O=Local,C=RU"
    if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
}

& $ApkSigner sign --ks $Keystore --ks-pass pass:android --key-pass pass:android --out $OutApk $AlignedApk
if ($LASTEXITCODE -ne 0) { throw "apksigner sign failed" }

& $ApkSigner verify --print-certs $OutApk
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed" }

# 7. Generate static OTA bundle (dist/ota/manifest.json + www/* + Lenta.apk)
Copy-Item -Path (Join-Path $AssetsWww "*") -Destination $OtaDistWww -Recurse -Force
Copy-Item -Path $OutApk -Destination (Join-Path $OtaDistDir "Lenta.apk") -Force

Push-Location $Root
try {
    @'
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const manifestXml = fs.readFileSync('android/AndroidManifest.xml', 'utf8');
const vcMatch = manifestXml.match(/android:versionCode="(\d+)"/);
const vnMatch = manifestXml.match(/android:versionName="([^"]+)"/);
const versionCode = Number(vcMatch ? vcMatch[1] : 1);
const versionName = vnMatch ? vnMatch[1] : '1.0';
const webVersion = Number(process.argv[2]);

const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const webFiles = [
  'index.html',
  'styles.css',
  'app.js',
  'icon.svg',
  'manifest.webmanifest',
  'catalog.json',
  'fonts/arimo-cyrillic.woff2',
  'fonts/arimo-cyrillic-ext.woff2',
  'fonts/arimo-latin.woff2',
  'fonts/arimo-latin-ext.woff2',
  'fonts/unbounded-cyrillic.woff2',
  'fonts/unbounded-latin.woff2',
];
const files = {};
for (const name of webFiles) {
  const full = path.join('dist/ota/www', name);
  if (fs.existsSync(full)) {
    files[name] = { url: 'www/' + name, sha256: sha256(full) };
  }
}

const otaManifest = {
  webVersion,
  apkVersionCode: versionCode,
  apkVersionName: versionName,
  apkUrl: 'Lenta.apk',
  apkSha256: sha256('dist/ota/Lenta.apk'),
  files,
};
fs.writeFileSync('dist/ota/manifest.json', JSON.stringify(otaManifest, null, 2));
'@ | node - "$WebVersion"
    if ($LASTEXITCODE -ne 0) { throw "ota manifest generation failed" }
} finally {
    Pop-Location
}

Write-Host "APK & OTA built successfully: $OutApk"
Get-Item $OutApk, (Join-Path $OtaDistDir "manifest.json") | Select-Object FullName, Length
