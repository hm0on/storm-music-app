package dev.storm.player

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioManager
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.media.session.MediaButtonReceiver
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/** What the player tells Android, and what Android's buttons tell the player. */
object Media {
  data class Now(
    val title: String,
    val artist: String,
    val coverUrl: String?,
    val durationMs: Long,
    val positionMs: Long,
    val playing: Boolean,
  )

  /** Set by StormPlugin: hands a press (play, pause, next, previous, seek) to the player. */
  @Volatile var onAction: ((String, Double?) -> Unit)? = null

  fun send(action: String, position: Double? = null) {
    onAction?.invoke(action, position)
  }
}

/**
 * The player notification: the track, its cover and the buttons, on the lock screen, in the shade,
 * for Bluetooth and the headset. While music plays it also keeps the app running in the
 * background (a foreground service), with the CPU and Wi-Fi awake for the stream. Paused, the
 * notification stays but can be swiped away; that ends it.
 */
class PlaybackService : Service() {
  companion object {
    private const val CHANNEL = "playback"
    private const val NOTIFICATION = 1
    private const val ACTIONS = PlaybackStateCompat.ACTION_PLAY or PlaybackStateCompat.ACTION_PAUSE or
      PlaybackStateCompat.ACTION_PLAY_PAUSE or PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
      PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or PlaybackStateCompat.ACTION_SEEK_TO or
      PlaybackStateCompat.ACTION_STOP

    private var now: Media.Now? = null
    private var instance: PlaybackService? = null

    /** The player says what plays (on the main thread). */
    fun show(ctx: Context, n: Media.Now) {
      now = n
      val s = instance
      if (s != null) {
        s.render()
      } else if (n.playing) {
        // it starts with playback, which the person starts with the app in front
        try {
          ContextCompat.startForegroundService(ctx, Intent(ctx, PlaybackService::class.java))
        } catch (_: Exception) {
          // not allowed from the background: the next update from the front starts it
        }
      }
    }

    /** Nothing to play any more. */
    fun stop(@Suppress("UNUSED_PARAMETER") ctx: Context) {
      now = null
      instance?.shutdown()
    }
  }

  private lateinit var session: MediaSessionCompat
  private val main = Handler(Looper.getMainLooper())
  private var foreground = false
  private var started = false
  private var cpu: PowerManager.WakeLock? = null
  private var wifi: WifiManager.WifiLock? = null
  private var noisyOn = false

  // the cover, fetched once per track
  private var coverFor: String? = null
  private var cover: Bitmap? = null

  /** Headphones pulled out: pause, as every player does. */
  private val noisy = object : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
      if (i.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) Media.send("pause")
    }
  }

  override fun onCreate() {
    super.onCreate()
    instance = this
    val nm = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL) == null) {
      val ch = NotificationChannel(CHANNEL, getString(R.string.playback_channel), NotificationManager.IMPORTANCE_LOW)
      ch.setShowBadge(false)
      nm.createNotificationChannel(ch)
    }
    session = MediaSessionCompat(this, "Storm").apply {
      setCallback(object : MediaSessionCompat.Callback() {
        override fun onPlay() = Media.send("play")
        override fun onPause() = Media.send("pause")
        // the notification swiped away: pause, and it stays gone until music plays again
        override fun onStop() {
          Media.send("pause")
          shutdown()
        }
        override fun onSkipToNext() = Media.send("next")
        override fun onSkipToPrevious() = Media.send("previous")
        override fun onSeekTo(pos: Long) = Media.send("seek", pos / 1000.0)
      })
      setSessionActivity(openApp())
      isActive = true
    }
    val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
    cpu = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "storm:playback").apply { setReferenceCounted(false) }
    val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
    @Suppress("DEPRECATION")
    wifi = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "storm:stream").apply { setReferenceCounted(false) }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // the buttons of the notification and of headsets arrive here
    MediaButtonReceiver.handleIntent(session, intent)
    render()
    return START_NOT_STICKY
  }

  override fun onBind(intent: Intent?): IBinder? = null

  /** Swiped away from the recent apps: the player is gone, so is its notification. */
  override fun onTaskRemoved(rootIntent: Intent?) {
    shutdown()
  }

  override fun onDestroy() {
    release()
    session.release()
    if (instance === this) instance = null
    super.onDestroy()
  }

  private fun openApp(): PendingIntent {
    val i = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(this, 0, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  private fun button(action: Long) = MediaButtonReceiver.buildMediaButtonPendingIntent(this, action)

  fun render() {
    val n = now
    if (n == null || instance !== this) {
      if (instance === this) shutdown()
      return
    }
    if (n.coverUrl != coverFor) loadCover(n.coverUrl)
    val meta = MediaMetadataCompat.Builder()
      .putString(MediaMetadataCompat.METADATA_KEY_TITLE, n.title)
      .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, n.artist)
      .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, n.durationMs)
    cover?.let { meta.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, it) }
    session.setMetadata(meta.build())
    session.setPlaybackState(
      PlaybackStateCompat.Builder()
        .setActions(ACTIONS)
        .setState(
          if (n.playing) PlaybackStateCompat.STATE_PLAYING else PlaybackStateCompat.STATE_PAUSED,
          n.positionMs.coerceIn(0, maxOf(0, n.durationMs)),
          if (n.playing) 1f else 0f,
          SystemClock.elapsedRealtime(),
        )
        .build(),
    )

    val playPause = if (n.playing) {
      NotificationCompat.Action(R.drawable.ic_pause, getString(R.string.pause), button(PlaybackStateCompat.ACTION_PAUSE))
    } else {
      NotificationCompat.Action(R.drawable.ic_play, getString(R.string.play), button(PlaybackStateCompat.ACTION_PLAY))
    }
    val notification = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.ic_notification)
      .setContentTitle(n.title)
      .setContentText(n.artist)
      .setLargeIcon(cover)
      .setContentIntent(openApp())
      .setDeleteIntent(button(PlaybackStateCompat.ACTION_STOP))
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setOngoing(n.playing)
      .addAction(R.drawable.ic_prev, getString(R.string.previous), button(PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS))
      .addAction(playPause)
      .addAction(R.drawable.ic_next, getString(R.string.next), button(PlaybackStateCompat.ACTION_SKIP_TO_NEXT))
      .setStyle(
        androidx.media.app.NotificationCompat.MediaStyle()
          .setMediaSession(session.sessionToken)
          .setShowActionsInCompactView(0, 1, 2),
      )
      .build()

    // a service started for playback must come to the front once, even if paused meanwhile
    if (n.playing || !started) {
      started = true
      try {
        ServiceCompat.startForeground(this, NOTIFICATION, notification,
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0)
        foreground = true
      } catch (_: Exception) {
        post(notification)
      }
    }
    if (n.playing) {
      hold()
    } else {
      if (foreground) {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_DETACH)
        foreground = false
      }
      post(notification)
      release()
    }
  }

  @SuppressLint("MissingPermission")
  private fun post(notification: android.app.Notification) {
    try {
      NotificationManagerCompat.from(this).notify(NOTIFICATION, notification)
    } catch (_: SecurityException) {
      // notifications are off for the app: the buttons still work from the lock screen session
    }
  }

  /** Playing: the CPU and Wi-Fi stay awake for the stream, and unplugged headphones pause. */
  @SuppressLint("WakelockTimeout")
  private fun hold() {
    if (cpu?.isHeld != true) cpu?.acquire()
    if (wifi?.isHeld != true) wifi?.acquire()
    if (!noisyOn) {
      ContextCompat.registerReceiver(this, noisy, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_NOT_EXPORTED)
      noisyOn = true
    }
  }

  private fun release() {
    if (cpu?.isHeld == true) cpu?.release()
    if (wifi?.isHeld == true) wifi?.release()
    if (noisyOn) {
      try { unregisterReceiver(noisy) } catch (_: Exception) {}
      noisyOn = false
    }
  }

  fun shutdown() {
    if (instance === this) instance = null
    release()
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    foreground = false
    NotificationManagerCompat.from(this).cancel(NOTIFICATION)
    session.isActive = false
    stopSelf()
  }

  private fun loadCover(url: String?) {
    coverFor = url
    cover = null
    if (url == null || !url.startsWith("https://")) return
    thread(name = "storm-cover") {
      val bmp = try {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = 8000
        c.readTimeout = 8000
        c.inputStream.use { BitmapFactory.decodeStream(it) }
      } catch (_: Exception) {
        null
      }
      main.post {
        if (coverFor == url && bmp != null && instance === this) {
          cover = bmp
          render()
        }
      }
    }
  }
}
