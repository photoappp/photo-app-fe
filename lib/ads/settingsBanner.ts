import { AppState, Platform } from "react-native";
import {
  getAdNetwork,
  refreshAdNetwork,
  subscribeAdNetwork,
} from "./adNetwork";
import {
  getAdsConsentState,
  retryAdsInitialization,
  subscribeToAdsConsent,
} from "./adsConsent";

const delays = [6000, 12000];
const now = () => performance.now();
type Request = { id: number; width: number; issued: boolean; loaded: boolean };
type Snapshot = {
  owner: symbol | null;
  request: Pick<Request, "id" | "width" | "loaded"> | null;
  visible: boolean;
  notice: boolean;
};

// The budget belongs to Settings for this process, not to a particular React mount.
class SettingsBanner {
  private owner: symbol | null = null;
  private width = 0;
  private focused = false;
  private cycle = 1;
  private serial = 0;
  private attempts = 0;
  private extra = false;
  private due = 0;
  private noticeUntil = 0;
  private initRetries = 0;
  private initDue = 0;
  private request: Request | null = null;
  private awaitingRemoval = false;
  private timer?: ReturnType<typeof setTimeout>;
  private waitingFor = "";
  private snapshot: Snapshot = {
    owner: null,
    request: null,
    visible: false,
    notice: false,
  };
  private listeners = new Set<() => void>();

  read = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private log(stage: string, details: Record<string, unknown> = {}) {
    console.info("[SettingsBanner]", {
      stage,
      platform: Platform.OS,
      cycle: this.cycle,
      request: this.request?.id,
      attempts: this.attempts,
      extra: this.extra,
      width: this.width,
      ...details,
    });
  }

  private dispose() {
    if (this.request) this.log(this.request.loaded ? "released" : "cancelled");
    if (this.request?.loaded) this.cycle++;
    this.request = null;
  }

  attach(owner: symbol) {
    if (this.owner !== owner) this.dispose();
    this.awaitingRemoval = false;
    this.owner = owner;
    this.focused = false;
    this.width = 0;
    const resumeOwner = () => {
      if (this.owner === owner) this.resume();
    };
    const stopNetwork = subscribeAdNetwork(resumeOwner);
    const stopConsent = subscribeToAdsConsent(resumeOwner);
    return () => {
      stopNetwork();
      stopConsent();
      if (this.owner !== owner) return;
      this.owner = null;
      this.dispose();
      this.resume();
    };
  }

  layout(owner: symbol, focused: boolean, width: number) {
    if (owner !== this.owner) return;
    if (this.width !== width) this.log("layout", { hostWidth: width });
    // Android can report the previous network while Wi-Fi is disconnecting.
    if (focused && !this.focused) refreshAdNetwork();
    this.focused = focused;
    this.width = width;
    this.resume();
  }

  // Wait for React to commit removal of the failed SDK view before replacing it.
  removed(owner: symbol) {
    if (owner !== this.owner || !this.awaitingRemoval) return;
    this.awaitingRemoval = false;
    this.resume();
  }

  private resume = () => {
    clearTimeout(this.timer);
    const time = now();
    const consent = getAdsConsentState();
    const active =
      !!this.owner &&
      this.focused &&
      AppState.currentState === "active" &&
      this.width > 0;
    const network = getAdNetwork();
    const online = network !== "checking" && network !== "offline";
    const allowed = consent.allowed === true && !consent.privacyOptionsOpen;
    const visible = active && allowed;
    let wake = Infinity;

    const waitingFor = !active
      ? "inactive"
      : consent.initializationFailed
        ? "initialization"
        : !allowed
          ? "consent-or-configuration"
          : !online
            ? network
            : "";
    if (waitingFor && waitingFor !== this.waitingFor)
      this.log("paused", { waitingFor });
    this.waitingFor = waitingFor;

    if (!allowed) this.dispose();
    if (allowed) {
      this.initRetries = this.initDue = 0;
    } else if (
      consent.initializationFailed &&
      !consent.privacyOptionsOpen &&
      this.initRetries < delays.length
    ) {
      // SDK initialization has its own budget. It never counts as a placement load.
      if (!this.initDue) this.initDue = time + delays[this.initRetries];
      if (active && online) {
        if (time >= this.initDue) {
          this.initRetries++;
          this.initDue = 0;
          this.log("retry-initialization");
          void retryAdsInitialization();
          return;
        }
        wake = this.initDue;
      }
    }

    if (visible && online && !this.awaitingRemoval) {
      // Keep the original adaptive width while it fits. Never resize a live creative.
      if (this.request?.loaded && this.request.width > this.width) {
        this.awaitingRemoval = true;
        this.dispose();
      }
      if (!this.request && !this.awaitingRemoval && this.due <= time) {
        if (this.attempts === 3 && !this.extra && this.due) {
          this.extra = true;
          this.cycle++;
          this.attempts = 0;
        }
        if (this.attempts < 3) {
          this.due = 0;
          this.request = {
            id: ++this.serial,
            width: this.width,
            issued: false,
            loaded: false,
          };
        }
      } else if (!this.request && this.due > time) wake = this.due;
    }
    if (this.request && !this.request.issued && (!visible || !online))
      this.dispose();
    const notice = visible && time < this.noticeUntil;
    if (notice) wake = Math.min(wake, this.noticeUntil);
    if (Number.isFinite(wake))
      this.timer = setTimeout(
        () => {
          if (this.due && this.due <= now() && !this.request)
            refreshAdNetwork();
          this.resume();
        },
        Math.max(0, wake - time),
      );

    const previous = this.snapshot;
    if (previous.visible !== visible) this.log(visible ? "visible" : "hidden");
    if (
      previous.owner !== this.owner ||
      previous.request?.id !== this.request?.id ||
      previous.request?.loaded !== this.request?.loaded ||
      previous.visible !== visible ||
      previous.notice !== notice
    ) {
      const request = this.request && {
        id: this.request.id,
        width: this.request.width,
        loaded: this.request.loaded,
      };
      this.snapshot = { owner: this.owner, request, visible, notice };
      this.listeners.forEach((listener) => listener());
    }
  };

  mounted(id: number) {
    if (this.request?.id !== id || this.request.issued) return;
    this.request.issued = true;
    this.attempts++;
    this.log("request", { requestWidth: this.request.width });
  }

  loaded(id: number, size: { width: number; height: number }) {
    if (this.request?.id !== id) return;
    this.log(this.request.loaded ? "refresh-loaded" : "loaded", size);
    if (this.request.loaded) return;
    this.request.loaded = true;
    this.attempts = this.due = this.noticeUntil = 0;
    this.extra = false;
    this.resume();
  }

  failed(id: number, error: Error & { code?: string; domain?: string }) {
    if (this.request?.id !== id || !this.request.issued) return;
    this.log(this.request.loaded ? "refresh-failed" : "initial-failed", {
      code: error.code,
      domain: error.domain,
      message: error.message
        ?.replace(/https?:\/\/\S+|ca-app-pub-\S+/gi, "[redacted]")
        .slice(0, 140),
    });
    // SDK refresh owns a successfully loaded view. Only retire a failed initial view.
    if (this.request.loaded) return;
    this.awaitingRemoval = true;
    this.request = null;
    const time = now();
    if (this.attempts < 3) this.due = time + delays[this.attempts - 1];
    else {
      this.noticeUntil = time + 10000;
      this.due = this.extra ? 0 : time + 70000;
    }
    this.resume();
  }

  impression(id: number) {
    if (this.request?.id === id)
      this.log("impression", { visible: this.snapshot.visible });
  }
}

export const settingsBanner = new SettingsBanner();
