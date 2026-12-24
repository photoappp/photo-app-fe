package expo.modules.picqlypro

import android.util.Base64
import com.android.billingclient.api.*
import com.android.billingclient.api.BillingClient.BillingResponseCode as Code
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.functions.Coroutine
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

private const val SKU = "picqly_pro_lifetime"
// PicQly Google Play licensing public key. Never use an app signing key here.
private const val PUBLIC_KEY = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAubs+IOPus3OvpGcdU4lhKwGSlX/kh2kyaHjZLIZBTw1Mz7b55p5wgarcXsCp1NXE7IrZ3JUWtxGyg4blav9y6dIjsOv21NlgFnj+ea7ywDstNpiGkQR1YUJZVBVrGh9RrfKCKOhv1cXUQRxivWSmw5D+isG9uHfBmNuwtR/KbpzQ8rfq4TMeWsjRiMcyTHBZhyKECNWnvazYVia9cm4P11CaIzTB3f/dv2pHUU1xynahGEIJX1VS4xnzZxeXe5tnkfZErS1gFm12bYHTfhfZ9eqKUPjUwEs+bTCNtTi5Y/R1ZzYzlMeaqXxoIYHfQFaQRFO2tW5CojuttGDaQKSd1wIDAQAB"

class PicQlyProModule : Module() {
  private val context get() = requireNotNull(appContext.reactContext)
  private val prefs get() = context.getSharedPreferences("picqly.pro", 0)
  private var resultRevision = 0L
  private val key by lazy {
    KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(Base64.decode(PUBLIC_KEY, Base64.DEFAULT)))
  }
  private val billing = lazy {
    BillingClient.newBuilder(context)
      .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
      .setListener { result, purchases ->
        val status = when (result.responseCode) {
          Code.OK -> {
            if (!purchases.isNullOrEmpty() && purchases.none { it.isPro() }) return@setListener
            "confirm"
          }
          Code.ITEM_ALREADY_OWNED -> "confirm"
          Code.USER_CANCELED -> "cancelled"
          else -> "failed"
        }
        resultRevision++
        if (status == "cancelled" || status == "failed") {
          prefs.edit().remove("submitted").apply()
        }
        sendEvent("changed", mapOf("status" to status))
      }.build()
  }
  private val client get() = billing.value

  override fun definition() = ModuleDefinition {
    Name("PicQlyPro")
    Events("changed")
    Function("cached") {
      val raw = prefs.getString("receipt", null)
      raw != null && runCatching {
        val purchase = Purchase(raw, prefs.getString("signature", null) ?: "")
        purchase.purchaseState == Purchase.PurchaseState.PURCHASED && verified(purchase)
      }.getOrDefault(false)
    }
    AsyncFunction("ownership") Coroutine { restore: Boolean ->
      connect()
      ownership(restore)
    }
    AsyncFunction("quote") Coroutine { ->
      connect()
      product().quote()
    }
    AsyncFunction("buy") Coroutine { expected: String ->
      connect()
      if (ownership() != "free") return@Coroutine "confirm"
      val item = product()
      if (item.quote()["key"] != expected) return@Coroutine "changedPrice"
      val details = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(item)
      item.oneTimePurchaseOfferDetails?.offerToken?.let { details.setOfferToken(it) }
      val params = BillingFlowParams.newBuilder().setProductDetailsParamsList(listOf(details.build())).build()
      withContext(Dispatchers.Main) {
        val activity = requireNotNull(appContext.currentActivity)
        val revision = resultRevision
        when (client.launchBillingFlow(activity, params).responseCode) {
          Code.OK -> {
            if (revision == resultRevision) prefs.edit().putBoolean("submitted", true).apply()
            "submitted"
          }
          Code.ITEM_ALREADY_OWNED -> "confirm"
          Code.USER_CANCELED -> "cancelled"
          else -> "failed"
        }
      }
    }
    OnDestroy {
      synchronized(billing) {
        connecting?.cancel()
        if (billing.isInitialized()) client.endConnection()
      }
    }
  }

  // Ownership and product queries share one setup, including a failed setup.
  private var connecting: CompletableDeferred<Unit>? = null

  private suspend fun connect() {
    val setup = synchronized(billing) {
      if (client.isReady) return
      connecting?.takeIf { it.isActive } ?: CompletableDeferred<Unit>().also { pending ->
        connecting = pending
        try {
          client.startConnection(object : BillingClientStateListener {
            override fun onBillingSetupFinished(result: BillingResult) {
              if (result.responseCode == Code.OK) pending.complete(Unit)
              else pending.completeExceptionally(IllegalStateException("Play setup failed"))
            }
            override fun onBillingServiceDisconnected() {
              pending.completeExceptionally(IllegalStateException("Play disconnected"))
            }
          })
        } catch (error: Exception) {
          pending.completeExceptionally(error)
        }
      }
    }
    setup.await()
  }

  private suspend fun product(): ProductDetails = suspendCancellableCoroutine { c ->
    val product = QueryProductDetailsParams.Product.newBuilder()
      .setProductId(SKU).setProductType(BillingClient.ProductType.INAPP).build()
    client.queryProductDetailsAsync(QueryProductDetailsParams.newBuilder().setProductList(listOf(product)).build()) { result, data ->
      val item = data.productDetailsList.singleOrNull { it.productId == SKU }
      if (result.responseCode == Code.OK && item != null) c.resume(item)
      else c.resumeWithException(IllegalStateException("Product unavailable"))
    }
  }

  private fun ProductDetails.quote(): Map<String, String> {
    val offer = requireNotNull(oneTimePurchaseOfferDetails)
    check(offer.formattedPrice.isNotBlank() && offer.priceAmountMicros > 0)
    return mapOf("price" to offer.formattedPrice, "currency" to offer.priceCurrencyCode,
      "key" to listOf(SKU, offer.offerToken, offer.priceCurrencyCode, offer.priceAmountMicros).joinToString("|"))
  }

  private fun Purchase.isPro() = productsList.any { it.productId == SKU }

  private fun verified(p: Purchase): Boolean {
    if (!p.isPro() || p.packageName != context.packageName || p.purchaseToken.isBlank()) return false
    return Signature.getInstance("SHA1withRSA").run {
      initVerify(key)
      update(p.originalJson.toByteArray(Charsets.UTF_8))
      verify(Base64.decode(p.signature, Base64.DEFAULT))
    }
  }

  private suspend fun ownership(restore: Boolean = false): String {
    val purchases = suspendCancellableCoroutine<List<Purchase>> { c ->
      val params = QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build()
      client.queryPurchasesAsync(params) { result, items ->
        if (result.responseCode == Code.OK) c.resume(items)
        else c.resumeWithException(IllegalStateException("Ownership unavailable"))
      }
    }
    val matches = purchases.filter { it.isPro() }
    val purchase = matches.firstOrNull { it.purchaseState == Purchase.PurchaseState.PURCHASED }
    if (purchase == null) {
      check(matches.all { it.purchaseState == Purchase.PurchaseState.PENDING })
      // A foreground query may run before the Play UI delivers its result.
      val unresolved = matches.isEmpty() && !restore && prefs.getBoolean("submitted", false)
      val edit = prefs.edit().remove("receipt").remove("signature")
      if (!unresolved) edit.remove("submitted")
      check(edit.commit())
      if (unresolved) return "submitted"
      return if (matches.isEmpty()) "free" else "pending"
    }
    check(verified(purchase))
    check(prefs.edit().remove("submitted").putString("receipt", purchase.originalJson).putString("signature", purchase.signature).commit())
    if (!purchase.isAcknowledged) {
      val params = AcknowledgePurchaseParams.newBuilder().setPurchaseToken(purchase.purchaseToken).build()
      val result = suspendCancellableCoroutine<BillingResult> { c ->
        client.acknowledgePurchase(params) { c.resume(it) }
      }
      if (result.responseCode != Code.OK) return "ownedUnfinished"
    }
    return "owned"
  }
}
