import * as Network from "expo-network";
import { AppState } from "react-native";

type Connectivity = "checking" | "unknown" | "online" | "offline";
let connectivity: Connectivity = "checking";
let revision = 0;
const listeners = new Set<() => void>();
let stop: (() => void) | undefined;

export const getAdNetwork = () => connectivity;

export function refreshAdNetwork() {
  if (connectivity !== "checking") refresh();
}

function publish(value: Connectivity) {
  connectivity = value;
  listeners.forEach((notify) => notify());
}

// A transition event may describe the old connection. Only trust the newest query.
function refresh(lastEvent: Network.NetworkState = {}) {
  const token = ++revision;
  publish("checking");
  function apply(state: Network.NetworkState) {
    if (token !== revision) return;
    if (state.isConnected === true && state.isInternetReachable !== false)
      publish("online");
    else if (state.type === Network.NetworkStateType.UNKNOWN)
      publish("unknown");
    else if (state.isConnected === false || state.isInternetReachable === false)
      publish("offline");
    else publish("unknown");
  }
  void Network.getNetworkStateAsync().then(apply, () => apply(lastEvent));
}

export function subscribeAdNetwork(listener: () => void) {
  listeners.add(listener);
  if (!stop) {
    const network = Network.addNetworkStateListener(refresh);
    const foreground = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
      else publish(connectivity);
    });
    stop = () => {
      ++revision;
      network.remove();
      foreground.remove();
      connectivity = "checking";
    };
    refresh();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      stop?.();
      stop = undefined;
    }
  };
}
