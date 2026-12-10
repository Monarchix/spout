package com.spout.spotdl

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.core.app.ServiceCompat
import java.io.File

/**
 * Keeps Spout alive with the screen off while the Rust side downloads. It
 * shows the `status` file's text and stops when the file goes away.
 */
class DownloadService : Service() {
  companion object {
    const val STATUS = "status"
    private const val CHANNEL = "downloads"
    private const val ID = 1

    fun start(context: Context) {
      try {
        context.startForegroundService(Intent(context, DownloadService::class.java))
      } catch (e: Exception) {
        // Android refuses while the app is in the background; the download
        // still runs, only without the screen-off guarantee.
        Log.w("Spout", "foreground service not started: $e")
      }
    }
  }

  private val handler = Handler(Looper.getMainLooper())
  private var wake: PowerManager.WakeLock? = null
  private val status by lazy { File(filesDir, STATUS) }
  private val manager by lazy { getSystemService(NotificationManager::class.java) }

  private val tick = object : Runnable {
    override fun run() {
      val text = readStatus()
      if (text == null) {
        stopSelf()
        return
      }
      manager.notify(ID, notification(text))
      handler.postDelayed(this, 1000)
    }
  }

  // The Rust side may delete the file between any check and the read.
  private fun readStatus(): String? = runCatching { status.readText() }.getOrNull()

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL, "Downloads", NotificationManager.IMPORTANCE_LOW)
    )
    val text = readStatus() ?: "Downloading"
    ServiceCompat.startForeground(
      this, ID, notification(text), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
    )
    if (wake == null) {
      wake = getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "spout:download")
        .apply { acquire(6 * 3600 * 1000L) }
      handler.post(tick)
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    handler.removeCallbacks(tick)
    wake?.takeIf { it.isHeld }?.release()
    super.onDestroy()
  }

  private fun notification(text: String): Notification {
    val open = PendingIntent.getActivity(
      this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE
    )
    return Notification.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.ic_stat_spout)
      .setContentTitle("Spout")
      .setContentText(text)
      .setProgress(0, 0, true)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setContentIntent(open)
      .build()
  }
}
