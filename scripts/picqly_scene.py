"""PicQly's iOS single-window launch contract."""


class SceneError(ValueError):
    """A launch failure must block delivery regardless of SDK deadlines."""


def verify_scene(info, executable):
    manifest = info.get("UIApplicationSceneManifest") or {}
    configs = manifest.get("UISceneConfigurations", {}).get("UIWindowSceneSessionRoleApplication", [])
    delegate = "PicQlySceneDelegate"
    if (manifest.get("UIApplicationSupportsMultipleScenes") is not False or len(configs) != 1
            or configs[0].get("UISceneDelegateClassName") != delegate):
        raise SceneError("Missing or invalid PicQly application scene configuration")
    if delegate.encode() not in executable or b"scene:willConnectToSession:options:" not in executable:
        raise SceneError("PicQly scene delegate or connection selector missing from executable")
    print("[Scene] PicQly application scene and delegate present")
