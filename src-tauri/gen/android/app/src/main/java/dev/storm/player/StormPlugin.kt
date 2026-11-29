package dev.storm.player

import android.app.Activity
import android.webkit.WebView
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class ListenArgs {
  lateinit var handler: Channel
}

@InvokeArg
class NowPlayingArgs {
  var title: String = ""
  var artist: String = ""
  var coverUrl: String? = null
  var durationMs: Long = 0
  var positionMs: Long = 0
  var playing: Boolean = false
  /** Nothing to play any more: the notification goes. */
  var stop: Boolean = false
}

@InvokeArg
class FetchArgs {
  var method: String = "GET"
  var url: String = ""
  var auth: String? = null
  var body: String? = null
}

/**
 * The app's own Android side, called from Rust:
 *  - `listen` / `update`: the player notification, lock screen and headset buttons (PlaybackService);
 *  - `scFetch`: SoundCloud's writes made by a real web page (ScBridge), past its bot guard.
 */
@TauriPlugin
class StormPlugin(private val activity: Activity) : Plugin(activity) {
  private var bridge: ScBridge? = null

  override fun load(webView: WebView) {
    bridge = ScBridge(activity)
  }

  @Command
  fun listen(invoke: Invoke) {
    val args = invoke.parseArgs(ListenArgs::class.java)
    Media.onAction = { action, position ->
      val data = JSObject()
      data.put("action", action)
      if (position != null) data.put("position", position)
      args.handler.send(data)
    }
    invoke.resolve()
  }

  @Command
  fun update(invoke: Invoke) {
    val a = invoke.parseArgs(NowPlayingArgs::class.java)
    invoke.resolve()
    activity.runOnUiThread {
      if (a.stop) PlaybackService.stop(activity)
      else PlaybackService.show(activity, Media.Now(a.title, a.artist, a.coverUrl, a.durationMs, a.positionMs, a.playing))
    }
  }

  @Command
  fun scFetch(invoke: Invoke) {
    val a = invoke.parseArgs(FetchArgs::class.java)
    val b = bridge ?: ScBridge(activity).also { bridge = it }
    b.send(a.method, a.url, a.auth, a.body) { status, text ->
      val res = JSObject()
      res.put("status", status)
      res.put("body", text)
      invoke.resolve(res)
    }
  }

  override fun onDestroy() {
    bridge?.destroy()
    bridge = null
  }
}
