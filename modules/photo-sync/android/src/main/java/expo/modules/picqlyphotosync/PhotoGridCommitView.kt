package expo.modules.picqlyphotosync

import android.content.Context
import android.view.ViewTreeObserver
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

// A zero-size sibling of the grid. The prop arrives in the same native mount
// transaction as the replacement rows, before Android traverses the window.
class PhotoGridCommitView(context: Context, appContext: AppContext) :
  ExpoView(context, appContext), ViewTreeObserver.OnPreDrawListener {
  private var revision = 0
  private var observer: ViewTreeObserver? = null

  fun onGridRevision(next: Int) {
    if (next == revision) return
    revision = next
    if (next == 0 || !isAttachedToWindow || !isShown || observer != null) return
    observer = viewTreeObserver.also { it.addOnPreDrawListener(this) }
  }

  private fun unregister() {
    observer?.takeIf { it.isAlive }?.removeOnPreDrawListener(this)
    observer = null
  }

  override fun onPreDraw(): Boolean {
    unregister()
    // Expo Image posts cached drawables to the main queue during layout.
    // Keep the last complete frame for this traversal only. Never wait for I/O.
    return !isShown || !hasWindowFocus()
  }

  override fun onDetachedFromWindow() {
    unregister()
    super.onDetachedFromWindow()
  }
}
