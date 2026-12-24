import { router } from "expo-router";
import ProShop from "@/components/ProShop";

function back() {
  if (router.canGoBack()) router.back();
  else router.replace("/");
}

export default function ShopScreen() {
  return <ProShop back={back} />;
}
