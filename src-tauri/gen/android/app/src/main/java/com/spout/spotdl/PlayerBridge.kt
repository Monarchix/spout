package com.spout.spotdl

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * `window.SpoutPlayer` in the page (src/lib/player.ts). Calls arrive on the
 * WebView's bridge thread and are run on the main thread, where the
 * MediaController lives. The page reads state by polling [state], a cached
 * string, so nothing here calls back into JavaScript.
 *
 * Only Spout's own bundled page is ever loaded in this WebView (links open in
 * the browser), so no other page can reach this object.
 */
class PlayerBridge(private val activity: Activity) {
  private val main = Handler(Looper.getMainLooper())
  private var controller: MediaController? = null
  private val pending = mutableListOf<(MediaController) -> Unit>()

  @Volatile private var stateJson = "{}"
  @Volatile private var queueJson = "[]"
  private var queueVersion = 0

  init {
    val token = SessionToken(activity, ComponentName(activity, PlaybackService::class.java))
    val future = MediaController.Builder(activity, token).buildAsync()
    future.addListener({
      val c = runCatching { future.get() }.getOrNull() ?: return@addListener
      controller = c
      c.addListener(object : Player.Listener {
        override fun onEvents(player: Player, events: Player.Events) {
          if (events.contains(Player.EVENT_TIMELINE_CHANGED)) refreshQueue(player)
          refreshState(player)
        }
      })
      refreshQueue(c)
      refreshState(c)
      pending.forEach { it(c) }
      pending.clear()
      main.post(tick)
    }, activity.mainExecutor)
  }

  /** Position moves without events: refresh twice a second. */
  private val tick = object : Runnable {
    override fun run() {
      controller?.let { refreshState(it) }
      main.postDelayed(this, 500)
    }
  }

  /** Stops the position refresh while Spout is not on screen. */
  fun pauseTick() = main.removeCallbacks(tick)
  fun resumeTick() { main.removeCallbacks(tick); if (controller != null) main.post(tick) }

  fun release() {
    main.removeCallbacks(tick)
    controller?.release()
    controller = null
  }

  private fun run(action: (MediaController) -> Unit) = main.post {
    val c = controller
    if (c == null) pending += action else action(c)
  }

  private fun refreshState(p: Player) {
    val meta = p.mediaMetadata
    stateJson = JSONObject()
      .put("index", if (p.mediaItemCount == 0) -1 else p.currentMediaItemIndex)
      .put("path", p.currentMediaItem?.mediaId ?: "")
      .put("title", meta.title?.toString() ?: "")
      .put("playing", p.isPlaying)
      .put("wantsToPlay", p.playWhenReady)
      .put("buffering", p.playbackState == Player.STATE_BUFFERING)
      .put("position", p.currentPosition.coerceAtLeast(0))
      .put("duration", p.duration.takeIf { it > 0 } ?: 0)
      .put("shuffle", p.shuffleModeEnabled)
      .put("repeat", p.repeatMode)
      .put("queueVersion", queueVersion)
      .put("error", p.playerError?.message ?: "")
      .toString()
  }

  private fun refreshQueue(p: Player) {
    val items = JSONArray()
    for (i in 0 until p.mediaItemCount) {
      val item = p.getMediaItemAt(i)
      val m = item.mediaMetadata
      items.put(
        JSONObject().put("path", item.mediaId).put("title", m.title?.toString() ?: "")
          .put("artist", m.artist?.toString() ?: "").put("album", m.albumTitle?.toString() ?: "")
      )
    }
    queueJson = items.toString()
    queueVersion++
  }

  private fun items(json: String): List<MediaItem> {
    val array = JSONArray(json)
    return (0 until array.length()).map { array.getJSONObject(it) }.filter { inMusic(it.getString("path")) }.map { o ->
      val path = o.getString("path")
      MediaItem.Builder()
        .setMediaId(path)
        .setUri(Uri.fromFile(File(path)))
        // The cover is read from the file itself by the player.
        .setMediaMetadata(
          MediaMetadata.Builder().setTitle(o.optString("title")).setArtist(o.optString("artist"))
            .setAlbumTitle(o.optString("album")).build()
        )
        .build()
    }
  }

  @JavascriptInterface fun state(): String = stateJson
  @JavascriptInterface fun queue(): String = queueJson

  @JavascriptInterface fun setQueue(json: String, index: Int, play: Boolean) {
    val list = items(json)
    // Start on the song that was tapped, even if songs before it were refused.
    val tapped = runCatching { JSONArray(json).getJSONObject(index).getString("path") }.getOrNull()
    val start = list.indexOfFirst { it.mediaId == tapped }.coerceAtLeast(0)
    if (list.isEmpty()) return
    run {
      it.setMediaItems(list, start, 0)
      it.prepare()
      it.playWhenReady = play
    }
  }

  @JavascriptInterface fun playNext(json: String) {
    val list = items(json)
    run { c ->
      if (c.mediaItemCount == 0) {
        c.setMediaItems(list); c.prepare()
      } else {
        c.addMediaItems(c.currentMediaItemIndex + 1, list)
      }
    }
  }

  @JavascriptInterface fun append(json: String) {
    val list = items(json)
    run { c ->
      c.addMediaItems(list)
      if (c.playbackState == Player.STATE_IDLE) c.prepare()
    }
  }

  @JavascriptInterface fun play() = run { if (it.playbackState == Player.STATE_ENDED) it.seekTo(0, 0); it.play() }
  @JavascriptInterface fun pause() = run { it.pause() }
  @JavascriptInterface fun next() = run { it.seekToNext() }
  @JavascriptInterface fun previous() = run { it.seekToPrevious() }
  @JavascriptInterface fun seekTo(ms: Long) = run { it.seekTo(ms) }
  @JavascriptInterface fun skipTo(index: Int) = run { if (index in 0 until it.mediaItemCount) it.seekTo(index, 0) }
  @JavascriptInterface fun setShuffle(on: Boolean) = run { it.shuffleModeEnabled = on }
  @JavascriptInterface fun setRepeat(mode: Int) = run { it.repeatMode = mode.coerceIn(0, 2) }
  @JavascriptInterface fun remove(index: Int) = run { if (index in 0 until it.mediaItemCount) it.removeMediaItem(index) }
  @JavascriptInterface fun move(from: Int, to: Int) = run {
    if (from in 0 until it.mediaItemCount && to in 0 until it.mediaItemCount) it.moveMediaItem(from, to)
  }

  /** The share sheet, with the songs as MediaStore links other apps can open. */
  @JavascriptInterface fun share(json: String) {
    val array = JSONArray(json)
    val paths = (0 until array.length()).map { array.getString(it) }.filter(::inMusic).toTypedArray()
    if (paths.isEmpty()) return
    val uris = ArrayList<Uri>()
    var answered = 0
    MediaScannerConnection.scanFile(activity, paths, null) { _, uri ->
      synchronized(uris) {
        if (uri != null) uris += uri
        if (++answered == paths.size && uris.isNotEmpty()) main.post { send(uris) }
      }
    }
  }

  private fun send(uris: ArrayList<Uri>) {
    val intent = if (uris.size == 1) {
      Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, uris[0])
    } else {
      Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
    }
    intent.type = "audio/*"
    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    activity.startActivity(Intent.createChooser(intent, null))
  }
}

/**
 * Only songs in the phone's shared storage may be played or shared: wherever
 * the user points Spout's output (Music, Download, ...), never app-private files.
 */
internal fun inMusic(path: String): Boolean {
  val shared = android.os.Environment.getExternalStorageDirectory()
  return runCatching { File(path).canonicalPath.startsWith(shared.canonicalPath + File.separator) }.getOrDefault(false)
}
