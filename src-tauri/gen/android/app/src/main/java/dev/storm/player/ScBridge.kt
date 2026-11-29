package dev.storm.player

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.graphics.Color
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject
import org.json.JSONTokener

/**
 * SoundCloud's writes (a like, a new playlist, adding to one) made by a real web page.
 *
 * SoundCloud's bot guard (DataDome) looks at how a connection itself looks, and the app's own
 * requests never look like a browser: reads it lets through, writes it stops. So a hidden web
 * view stays on soundcloud.com (it shares the sign-in cookies with the app's own view) and the
 * page makes each write with `fetch`, as the website does. When the guard wants a captcha, the
 * page comes forward with it; once solved, the call is made again.
 */
class ScBridge(private val activity: Activity) {
  private class Job(val method: String, val url: String, val auth: String?, val body: String?, val done: (Int, String) -> Unit)

  companion object {
    private const val HOME = "https://soundcloud.com/"
    private const val READY_WAIT_MS = 25_000L
    private const val ANSWER_WAIT_MS = 20_000L
    private const val CAPTCHA_WAIT_MS = 180_000L

    /** The captcha page the guard's block points to: https, on the guard's own domain only. */
    fun captchaUrl(body: String): String? = try {
      val u = Uri.parse(JSONObject(body).getString("url"))
      val host = u.host ?: ""
      if (u.scheme == "https" && (host == "captcha-delivery.com" || host.endsWith(".captcha-delivery.com"))) u.toString() else null
    } catch (_: Exception) {
      null
    }

    private fun js(s: String?): String = if (s == null) "null" else JSONObject.quote(s)
  }

  private val main = Handler(Looper.getMainLooper())
  private val queue = ArrayDeque<Job>()
  private var busy = false
  private var seq = 0
  private var web: WebView? = null
  private var dialog: Dialog? = null

  fun send(method: String, url: String, auth: String?, body: String?, done: (Int, String) -> Unit) {
    main.post {
      queue.addLast(Job(method, url, auth, body, done))
      pump()
    }
  }

  fun destroy() {
    main.post {
      dialog?.dismiss()
      dialog = null
      drop()
    }
  }

  /** One call at a time: the page has one answer slot per call, but one captcha at a time. */
  private fun pump() {
    if (busy) return
    val job = queue.removeFirstOrNull() ?: return
    busy = true
    run(job, retried = false)
  }

  private fun finish(job: Job, status: Int, text: String) {
    try { job.done(status, text) } catch (_: Exception) {}
    busy = false
    pump()
  }

  private fun drop() {
    web?.let {
      (it.parent as? ViewGroup)?.removeView(it)
      it.destroy()
    }
    web = null
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun view(): WebView {
    web?.let { return it }
    val w = WebView(activity)
    w.settings.javaScriptEnabled = true
    w.settings.domStorageEnabled = true
    w.webViewClient = object : WebViewClient() {
      // it stays on SoundCloud (the captcha opens inside the page)
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        val host = request.url.host ?: return true
        return !(host == "soundcloud.com" || host.endsWith(".soundcloud.com") || host.endsWith("captcha-delivery.com"))
      }
    }
    w.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    hide(w)
    w.loadUrl(HOME)
    web = w
    return w
  }

  /** Out of sight: a pixel behind the player, never in the way of a touch. */
  private fun hide(w: WebView) {
    (w.parent as? ViewGroup)?.removeView(w)
    w.visibility = View.INVISIBLE
    w.isFocusable = false
    activity.addContentView(w, FrameLayout.LayoutParams(1, 1))
  }

  private fun eval(script: String, then: (String?) -> Unit) {
    val w = web ?: return then(null)
    w.evaluateJavascript(script) { then(it) }
  }

  /** The page is up on soundcloud.com with the guard's own script, which signs the guarded calls. */
  private fun whenReady(then: (Boolean) -> Unit) {
    val start = SystemClock.uptimeMillis()
    fun check() {
      val waited = SystemClock.uptimeMillis() - start
      if (waited > READY_WAIT_MS) return then(false)
      eval(
        "(document.readyState === 'complete' && /(^|\\.)soundcloud\\.com$/.test(location.hostname) && (${waited > 10_000} || performance.getEntriesByType('resource').some((e) => /\\/tags\\.js/.test(e.name))))",
      ) { r ->
        if (r == "true") main.postDelayed({ then(true) }, 400) else main.postDelayed({ check() }, 150)
      }
    }
    check()
  }

  private fun run(job: Job, retried: Boolean) {
    view()
    whenReady { ok ->
      if (!ok) {
        drop()
        return@whenReady finish(job, 0, "soundcloud.com did not open")
      }
      fetch(job) { status, text ->
        val captcha = if (status == 403 && !retried) captchaUrl(text) else null
        if (captcha == null) return@fetch finish(job, status, text)
        captcha(captcha) { solved ->
          if (solved) run(job, retried = true) else finish(job, status, text)
        }
      }
    }
  }

  private fun fetch(job: Job, then: (Int, String) -> Unit) {
    val id = ++seq
    val script = """(async () => {
  const put = (o) => { (window.__storm = window.__storm || {})[$id] = o; };
  try {
    const headers = { 'Accept': 'application/json, text/javascript, */*; q=0.01' };
    const auth = ${js(job.auth)};
    const body = ${js(job.body)};
    if (auth) headers['Authorization'] = 'OAuth ' + auth;
    if (body !== null) headers['Content-Type'] = 'application/json';
    const r = await fetch(${js(job.url)}, { method: ${js(job.method)}, headers, body, credentials: 'include', mode: 'cors' });
    const t = await r.text();
    put({ s: r.status, t: t.slice(0, 200000) });
  } catch (e) { put({ s: 0, t: String(e) }); }
})(); true"""
    val start = SystemClock.uptimeMillis()
    eval(script) {
      fun poll() {
        if (SystemClock.uptimeMillis() - start > ANSWER_WAIT_MS) {
          // a page that stopped answering is opened afresh next time
          drop()
          return then(0, "SoundCloud did not answer in time")
        }
        eval("(() => { const a = window.__storm && window.__storm[$id]; if (!a) return null; delete window.__storm[$id]; return JSON.stringify(a); })()") { r ->
          val answer = try { (JSONTokener(r).nextValue() as? String)?.let { JSONObject(it) } } catch (_: Exception) { null }
          if (answer == null) main.postDelayed({ poll() }, 80)
          else then(answer.optInt("s", 0), answer.optString("t", ""))
        }
      }
      poll()
    }
  }

  /**
   * The guard wants a captcha: its own script shows it on the page (as on the website), so the
   * page comes forward and waits for the script to say it was passed. Should the script not show
   * it, the page shows the captcha itself and keeps the cookie it hands over.
   */
  private fun captcha(url: String, then: (Boolean) -> Unit) {
    val w = web ?: return then(false)
    val script = """(() => {
  window.__stormSolved = false;
  const done = () => { window.__stormSolved = true; };
  for (const ev of ['dd_response_passed', 'dd_captcha_passed']) window.addEventListener(ev, done, { once: true });
  setTimeout(() => {
    if (document.querySelector('iframe[src*="captcha-delivery"]')) return; // the guard shows it
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#0b0b0b';
    const frame = document.createElement('iframe');
    frame.src = ${js(url)};
    frame.style.cssText = 'width:100%;height:100%;border:0';
    wrap.appendChild(frame);
    document.documentElement.appendChild(wrap);
    const onMessage = (e) => {
      // only the captcha frame we opened, served over https from the guard's own domain
      if (e.source !== frame.contentWindow) return;
      try {
        const u = new URL(e.origin);
        if (u.protocol !== 'https:' || !(u.hostname === 'captcha-delivery.com' || u.hostname.endsWith('.captcha-delivery.com'))) return;
      } catch (_) { return; }
      let d = e.data;
      try { if (typeof d === 'string') d = JSON.parse(d); } catch (_) {}
      // and only the guard's own cookie
      if (!d || typeof d.cookie !== 'string' || !/^datadome=[^;]+/.test(d.cookie)) return;
      document.cookie = d.cookie;
      window.removeEventListener('message', onMessage);
      wrap.remove();
      done();
    };
    window.addEventListener('message', onMessage);
  }, 2500);
})(); true"""

    // the page in a sheet over the player, with a way out
    val d = Dialog(activity, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
    d.requestWindowFeature(Window.FEATURE_NO_TITLE)
    val root = LinearLayout(activity).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(Color.rgb(11, 11, 11))
      fitsSystemWindows = true
    }
    val bar = LinearLayout(activity).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(36, 24, 12, 24)
    }
    bar.addView(TextView(activity).apply {
      text = activity.getString(R.string.captcha_title)
      setTextColor(Color.rgb(236, 230, 218))
      textSize = 15f
    }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
    bar.addView(Button(activity).apply {
      text = activity.getString(R.string.close)
      setOnClickListener { d.dismiss() }
    })
    root.addView(bar)
    (w.parent as? ViewGroup)?.removeView(w)
    w.visibility = View.VISIBLE
    w.isFocusable = true
    root.addView(w, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
    d.setContentView(root)

    var over = false
    val start = SystemClock.uptimeMillis()
    fun end(solved: Boolean) {
      if (over) return
      over = true
      dialog = null
      if (d.isShowing) d.dismiss()
      if (web === w) {
        root.removeView(w)
        hide(w)
      }
      then(solved)
    }
    d.setOnDismissListener { end(false) }
    dialog = d
    d.show()
    w.requestFocus()
    eval(script) {}
    fun poll() {
      if (over) return
      if (SystemClock.uptimeMillis() - start > CAPTCHA_WAIT_MS) return end(false)
      eval("window.__stormSolved === true") { r ->
        if (r == "true") end(true) else main.postDelayed({ poll() }, 250)
      }
    }
    poll()
  }
}
