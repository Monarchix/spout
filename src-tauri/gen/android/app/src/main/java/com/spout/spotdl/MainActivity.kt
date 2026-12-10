package com.spout.spotdl

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.FileObserver
import android.system.Os
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File

class MainActivity : TauriActivity() {
  private var statusWatch: FileObserver? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    // Read by the Rust side (src-tauri/src/android.rs) as it starts.
    Os.setenv("SPOTDL_GUI_DATA_DIR", filesDir.path, true)
    Os.setenv("SPOUT_DEPS_DIR", File(filesDir, "deps").path, true)
    Os.setenv("SPOUT_NATIVE_DIR", applicationInfo.nativeLibraryDir, true)
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // The WebView reports no inset for the gesture bar, so the page would sit
    // under it: keep the content clear of the system bars here instead.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content)) { v, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      // Edge to edge, the keyboard no longer resizes the window: make room for it
      // here, so whatever is being typed into stays above it on every screen.
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
      WindowInsetsCompat.CONSUMED
    }
    // Back would close the window, and with it the app and any download:
    // step aside instead, the way a music player does.
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        // An open sheet or page in Spout closes first (src/lib/back.ts).
        val web = webView
        if (web == null) {
          moveTaskToBack(true)
          return
        }
        web.evaluateJavascript("window.__spoutBack ? window.__spoutBack() : false") { closed ->
          if (closed != "true") moveTaskToBack(true)
        }
      }
    })
    // Restored from Recents after the process died: the old share intent
    // comes back, and its link is already in the queue.
    val fromHistory = intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
    if (savedInstanceState == null && !fromHistory) takeShare(intent)
    val wanted = if (Build.VERSION.SDK_INT >= 33) {
      listOf(Manifest.permission.POST_NOTIFICATIONS, Manifest.permission.READ_MEDIA_AUDIO)
    } else {
      listOf(Manifest.permission.READ_EXTERNAL_STORAGE)
    }.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
    if (wanted.isNotEmpty()) requestPermissions(wanted.toTypedArray(), 1)
    // The Rust side writes `status` while a download runs.
    statusWatch = object : FileObserver(filesDir, MOVED_TO) {
      override fun onEvent(event: Int, path: String?) {
        if (path == DownloadService.STATUS) DownloadService.start(this@MainActivity)
      }
    }.also { it.startWatching() }
    if (File(filesDir, DownloadService.STATUS).exists()) DownloadService.start(this)
  }

  private var player: PlayerBridge? = null

  private var webView: WebView? = null

  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView
    player = PlayerBridge(this).also { webView.addJavascriptInterface(it, "SpoutPlayer") }
  }

  override fun onStart() { super.onStart(); player?.resumeTick() }
  override fun onStop() { player?.pauseTick(); super.onStop() }

  override fun onDestroy() {
    player?.release()
    webView = null
    statusWatch?.stopWatching()
    super.onDestroy()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    takeShare(intent)
  }

  /** "Share to Spout": the text goes to inbox/, which the Rust side reads. */
  private fun takeShare(intent: Intent?) {
    if (intent?.action != Intent.ACTION_SEND) return
    val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return
    intent.action = null // a rotation must not add it twice
    val name = "${System.currentTimeMillis()}-${System.nanoTime()}.txt"
    val part = File(filesDir, "$name.part")
    part.writeText(text)
    part.renameTo(File(File(filesDir, "inbox").apply { mkdirs() }, name))
  }
}
