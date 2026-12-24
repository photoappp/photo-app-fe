"""Check the manually maintained iOS target against Expo config without regenerating it."""
import json
from pathlib import Path
import plistlib
import re

root = Path(__file__).resolve().parents[1]
ios = root / "ios"
config = json.loads((root / "app.json").read_text("utf-8"))["expo"]
target = config["ios"]
info = plistlib.loads((ios / "PicQly/Info.plist").read_bytes())
project = (ios / "PicQly.xcodeproj/project.pbxproj").read_text("utf-8")
pods = json.loads((ios / "Podfile.properties.json").read_text("utf-8"))
firebase = plistlib.loads((root / target["googleServicesFile"]).read_bytes())
plugins = {p[0]: p[1] for p in config["plugins"] if isinstance(p, list)}


def check(name, actual, expected):
    if actual != expected:
        raise SystemExit(f"iOS configuration mismatch: {name}")


bundle = target["bundleIdentifier"]
scene = info["UIApplicationSceneManifest"]
check("single window", scene["UIApplicationSupportsMultipleScenes"], False)
roles = scene["UISceneConfigurations"]["UIWindowSceneSessionRoleApplication"]
check("scene delegate", [role["UISceneDelegateClassName"] for role in roles], ["PicQlySceneDelegate"])
swift = (ios / "PicQly/AppDelegate.swift").read_text("utf-8")
for marker in ("@objc(PicQlySceneDelegate)", "UIWindowSceneDelegate", "UIWindow(windowScene:",
               "willConnectTo session:", "sceneDidBecomeActive", "sceneDidEnterBackground"):
    check(marker, marker in swift, True)
check("one React startup", swift.count("factory.startReactNative("), 1)
check("bundle", set(re.findall(r'PRODUCT_BUNDLE_IDENTIFIER = "?([^";]+)"?;', project)), {bundle})
check("Firebase bundle", firebase["BUNDLE_ID"], bundle)
check("device family", set(re.findall(r'TARGETED_DEVICE_FAMILY = "?([^";]+)"?;', project)),
      {"1,2" if target["supportsTablet"] else "1"})
check("CFBundleIdentifier", info["CFBundleIdentifier"], "$(PRODUCT_BUNDLE_IDENTIFIER)")
check("display name", info["CFBundleDisplayName"], config["name"])
check("scheme", any(config["scheme"] in item["CFBundleURLSchemes"]
                    for item in info["CFBundleURLTypes"]), True)
check("appearance", info["UIUserInterfaceStyle"].lower(), config["userInterfaceStyle"])
check("orientation", config["orientation"], "portrait")
check("iPhone orientations", set(info["UISupportedInterfaceOrientations"]),
      {"UIInterfaceOrientationPortrait", "UIInterfaceOrientationPortraitUpsideDown"})
check("architecture", info["RCTNewArchEnabled"], config["newArchEnabled"])
check("Pods architecture", pods["newArchEnabled"], str(config["newArchEnabled"]).lower())
check("frameworks", pods["ios.useFrameworks"], plugins["expo-build-properties"]["ios"]["useFrameworks"])
check("AdMob", info["GADApplicationIdentifier"], plugins["react-native-google-mobile-ads"]["iosAppId"])
for key, value in target["infoPlist"].items():
    check(key, info[key], value)
check("photo permission", info["NSPhotoLibraryUsageDescription"], plugins["expo-media-library"]["photosPermission"])
check("photo write permission", "NSPhotoLibraryAddUsageDescription" in info, False)
print("PicQly native iOS configuration verified")
