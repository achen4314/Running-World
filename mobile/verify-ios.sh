#!/bin/bash
# Run on a Mac with Xcode after the simulator build.
set -euo pipefail
app="${1:-build/Build/Products/Debug-iphonesimulator/App.app}"
test -x "$app/App"
version=$(node -p 'require("./package.json").version')
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Info.plist")" = "$version"
/usr/libexec/PlistBuddy -c 'Print :NSCameraUsageDescription' "$app/Info.plist"
bundle=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")
test "$bundle" = com.achen4314.runningworld
for file in index.html js/core/{sets,budget}.js js/ui/{cloud,assistant}.js; do
  cmp "$file" "$app/public/$file"
done
device=$(xcrun simctl list devices available -j | node -e '
const data=JSON.parse(require("fs").readFileSync(0,"utf8"));
const phones=Object.entries(data.devices).filter(([key])=>key.includes("iOS-")).flatMap(([,v])=>v);
console.log(phones.find(d=>d.name.startsWith("iPhone")&&d.state==="Shutdown").udid)')
xcrun simctl boot "$device"
trap 'xcrun simctl shutdown "$device"' EXIT
xcrun simctl bootstatus "$device" -b
xcrun simctl install "$device" "$app"
launch=$(xcrun simctl launch "$device" "$bundle")
echo "$launch"
sleep 8
kill -0 "${launch##* }"
xcrun simctl io "$device" screenshot running-world-ios.png
