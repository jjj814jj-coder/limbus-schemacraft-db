Add-Type -AssemblyName System.Drawing
$dir = Join-Path $PSScriptRoot "..\assets\portraits"
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" }
$encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
$encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, 85L)
$files = Get-ChildItem -Path $dir -Filter "*.png"
foreach ($f in $files) {
  $jpgPath = [System.IO.Path]::ChangeExtension($f.FullName, ".jpg")
  $img = [System.Drawing.Image]::FromFile($f.FullName)
  $img.Save($jpgPath, $codec, $encParams)
  $img.Dispose()
  Remove-Item $f.FullName -Force
}
Write-Output ("Converted {0} PNGs to JPG." -f $files.Count)
