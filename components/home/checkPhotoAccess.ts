import * as MediaLibrary from "expo-media-library";
import { PermissionsAndroid, Platform } from "react-native";

export async function checkPhotoAccess(requestOnFirstUse = false) {
  let prompted = false;
  if (requestOnFirstUse || Platform.OS !== "android") {
    let permission = await MediaLibrary.getPermissionsAsync(false, ["photo"]);
    if (
      requestOnFirstUse &&
      permission.status === "undetermined" &&
      permission.canAskAgain
    ) {
      prompted = true;
      permission = await MediaLibrary.requestPermissionsAsync(false, ["photo"]);
    }
    if (Platform.OS !== "android") {
      if (
        Platform.OS === "ios" &&
        permission.granted &&
        permission.accessPrivileges === "limited"
      ) {
        return limitedPhotoAccess();
      }
      return {
        granted: permission.granted,
        firstFullAccess:
          prompted &&
          Platform.OS === "ios" &&
          permission.granted &&
          permission.accessPrivileges === "all",
      };
    }
  }
  // Expo's combined result can also include ACCESS_MEDIA_LOCATION.
  const permissions = PermissionsAndroid.PERMISSIONS;
  const readPhotos =
    Platform.Version >= 33
      ? permissions.READ_MEDIA_IMAGES
      : permissions.READ_EXTERNAL_STORAGE;
  if (await PermissionsAndroid.check(readPhotos)) {
    return { granted: true, firstFullAccess: prompted };
  }
  if (
    Platform.Version < 34 ||
    !(await PermissionsAndroid.check(
      permissions.READ_MEDIA_VISUAL_USER_SELECTED,
    ))
  ) {
    return { granted: false, firstFullAccess: false };
  }

  return limitedPhotoAccess();
}

// Limited access can expose zero photos. Ignore all current search filters.
async function limitedPhotoAccess() {
  const page = await MediaLibrary.getAssetsAsync({
    first: 1,
    mediaType: MediaLibrary.MediaType.photo,
  });
  return { granted: page.assets.length > 0, firstFullAccess: false };
}
