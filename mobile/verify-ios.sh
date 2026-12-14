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
for file in index.html css/first.css js/core/{sets,budget,atlas-map}.js js/ui/{cloud,assistant,atlas}.js; do
  cmp "$file" "$app/public/$file"
done
device=$(xcrun simctl list devices available -j | node -e '
const data=JSON.parse(require("fs").readFileSync(0,"utf8"));
const phones=Object.entries(data.devices).filter(([key])=>key.includes("iOS-"))
 .flatMap(([runtime,list])=>list.map(device=>({...device,runtime})))
 .filter(d=>d.name.startsWith("iPhone")&&d.state==="Shutdown");
const score=d=>(d.runtime.includes("iOS-18-")?10:0)+(d.name.includes("SE")?3:/iPhone 1[56]$/.test(d.name)?1:0);
const selected=phones.sort((a,b)=>score(b)-score(a))[0];
if(!selected) throw Error("No iPhone simulator");
console.error(selected.name,selected.runtime);
console.log(selected.udid)')
echo "Booting iPhone"
xcrun simctl boot "$device"
# A hosted runner is discarded after the job. Only stop a local simulator here.
if [[ "${GITHUB_ACTIONS:-}" != true ]]; then
  trap 'xcrun simctl shutdown "$device"' EXIT
fi
# Check the actual service needed for each operation. System migrations can
# continue after the simulator is able to install and launch the app.
retry() {
  local attempt
  for attempt in {1..15}; do
    if "$@"; then return 0; fi
    sleep 5
  done
  return 1
}
echo "Installing app"
retry xcrun simctl install "$device" "$app"
echo "Launching app"
launch=$(retry xcrun simctl launch "$device" "$bundle")
echo "$launch"
# WebKit's first launch can finish well after simctl returns a process ID.
# A blank frame must never count as a successful launch.
verify_render() {
  local attempt
  for attempt in {1..20}; do
    sleep 6
    kill -0 "${launch##* }" 2>/dev/null || return 1
    if xcrun simctl io "$device" screenshot running-world-ios.png &&
       node mobile/verify-graph.mjs running-world-ios.png; then
      kill -0 "${launch##* }"
      return
    fi
  done
  return 1
}
if ! verify_render; then
  echo "First launch did not render the graph. Retrying after startup."
  launch=$(retry xcrun simctl launch --terminate-running-process "$device" "$bundle")
  echo "$launch"
  verify_render
fi
