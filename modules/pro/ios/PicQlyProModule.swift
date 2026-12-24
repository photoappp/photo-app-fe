import ExpoModulesCore
import StoreKit

private let sku = "picqly_pro_lifetime"
private let requestStarted = sku + ".requestStarted"
private enum StoreError: Error { case unavailable, unverified }

public final class PicQlyProModule: Module {
  private var observer: Task<Void, Never>?

  public func definition() -> ModuleDefinition {
    Name("PicQlyPro")
    Events("changed")
    OnStartObserving { [weak self] in
      self?.observer = Task { [weak self] in
        for await update in Transaction.updates {
          guard !Task.isCancelled else { break }
          guard update.unsafePayloadValue.productID == sku else { continue }
          // The coordinator serializes updates with purchases and restores.
          self?.sendEvent("changed", ["status": "refresh"])
        }
      }
    }
    OnStopObserving { [weak self] in self?.observer?.cancel() }
    OnDestroy { [weak self] in self?.observer?.cancel() }

    Function("cached") { () -> Bool in
      UserDefaults.standard.string(forKey: sku) == "owned"
    }
    AsyncFunction("ownership") { (restore: Bool) async throws -> String in
      if restore { try await AppStore.sync() }
      return try await Self.reconcile(restoring: restore)
    }
    AsyncFunction("quote") { () async throws -> [String: String] in
      let item = try await Self.product()
      return Self.quote(item)
    }
    AsyncFunction("buy") { (expected: String) async throws -> String in
      guard try await Self.reconcile() == "free" else { return "confirm" }
      let item = try await Self.product()
      let current = Self.quote(item)
      let parts = expected.components(separatedBy: "|")
      guard parts.count == 3, parts[0] == sku else { throw StoreError.unavailable }
      if current["currency"] == parts[1], current["key"] != expected { return "changedPrice" }
      let defaults = UserDefaults.standard
      defaults.set(Date(), forKey: requestStarted)
      defaults.set("submitted", forKey: sku)
      let outcome: Product.PurchaseResult
      do {
        outcome = try await item.purchase()
      } catch StoreKitError.userCancelled {
        Self.clearRequest()
        return "cancelled"
      }
      switch outcome {
      case .userCancelled:
        Self.clearRequest()
        return "cancelled"
      case .pending:
        defaults.set("pending", forKey: sku)
        return "pending"
      case .success(let result):
        let transaction = try Self.checked(result)
        guard transaction.revocationDate == nil else { throw StoreError.unverified }
        defaults.set("owned", forKey: sku)
        defaults.removeObject(forKey: requestStarted)
        await transaction.finish()
        return "owned"
      @unknown default: throw StoreError.unavailable
      }
    }
  }

  private static func product() async throws -> Product {
    guard let item = try await Product.products(for: [sku]).first,
          item.id == sku, item.type == .nonConsumable, item.price > 0,
          !item.displayPrice.isEmpty else { throw StoreError.unavailable }
    return item
  }

  private static func quote(_ item: Product) -> [String: String] {
    let code = item.priceFormatStyle.currencyCode
    return ["price": item.displayPrice, "currency": code,
            "key": [sku, code, NSDecimalNumber(decimal: item.price).stringValue].joined(separator: "|")]
  }

  private static func checked(_ result: VerificationResult<Transaction>) throws -> Transaction {
    guard case .verified(let tx) = result, tx.productID == sku,
          tx.productType == .nonConsumable, tx.appBundleID == Bundle.main.bundleIdentifier
    else { throw StoreError.unverified }
    return tx
  }

  private static func clearRequest() {
    UserDefaults.standard.set("free", forKey: sku)
    UserDefaults.standard.removeObject(forKey: requestStarted)
  }

  private static func reconcile(restoring: Bool = false) async throws -> String {
    var unfinished: [Transaction] = []
    for await result in Transaction.unfinished where result.unsafePayloadValue.productID == sku {
      unfinished.append(try checked(result))
    }
    var owned = false
    for await result in Transaction.currentEntitlements where result.unsafePayloadValue.productID == sku {
      let tx = try checked(result)
      if tx.revocationDate == nil { owned = true }
    }
    let defaults = UserDefaults.standard
    // Never finish an unrevoked purchase that could not yet be delivered.
    if !owned && unfinished.contains(where: { $0.revocationDate == nil }) {
      throw StoreError.unavailable
    }
    let previous = defaults.string(forKey: sku)
    var state = owned ? "owned" : "free"
    if !owned && (previous == "pending" || previous == "submitted") {
      // A historical refund must not clear a newer approval request.
      let started = defaults.object(forKey: requestStarted) as? Date
      let revoked = started.map { start in
        unfinished.contains { $0.purchaseDate >= start && $0.revocationDate != nil }
      } ?? false
      if !revoked {
        if previous == "pending" { state = "pending" }
        else if !restoring { state = "submitted" }
      }
    }
    defaults.set(state, forKey: sku)
    if state == "free" || state == "owned" {
      defaults.removeObject(forKey: requestStarted)
    }
    for tx in unfinished where owned || tx.revocationDate != nil {
      await tx.finish()
    }
    return state
  }
}
