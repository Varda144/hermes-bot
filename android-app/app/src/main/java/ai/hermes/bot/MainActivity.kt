package ai.hermes.bot

import android.annotation.SuppressLint
import android.app.Activity
import android.os.Bundle
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Single-activity host. The entire UI is HTML/CSS/JS shipped in assets/.
 * JavaScript calls HermesBridge.request(...); we perform a blocking HTTP call on
 * a worker thread and invoke window.HermesCallback(...) back on the UI thread.
 */
class MainActivity : Activity() {

    private lateinit var webView: WebView
    private val httpExecutor = Executors.newFixedThreadPool(4)

    /** Number of JS screens on the stack; JS keeps it in sync so Back exits at root. */
    @Volatile
    private var stackDepth = 1

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this)
        setContentView(webView)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = true
            javaScriptCanOpenWindowsAutomatically = false
            loadWithOverviewMode = true
            useWideViewPort = true
            cacheMode = WebSettings.LOAD_NO_CACHE
        }
        webView.webViewClient = WebViewClient()
        webView.addJavascriptInterface(HermesBridge(), "HermesBridge")
        webView.loadUrl("file:///android_asset/index.html")
    }

    @Suppress("MissingSuperCall", "DEPRECATION")
    override fun onBackPressed() {
        if (stackDepth > 1) {
            webView.evaluateJavascript("window.HermesBack && window.HermesBack()", null)
        } else {
            super.onBackPressed()
        }
    }

    override fun onDestroy() {
        httpExecutor.shutdownNow()
        webView.destroy()
        super.onDestroy()
    }

    inner class HermesBridge {

        /** Called by JS to tell native how deep the in-page navigation stack is. */
        @JavascriptInterface
        fun setStackDepth(depth: Int) {
            stackDepth = if (depth > 0) depth else 1
        }

        /**
         * Perform an HTTP request synchronously on a background thread.
         *
         * @param method       GET / POST / PUT / DELETE
         * @param url          fully-qualified URL
         * @param headersJson  JSON object of header name -> value
         * @param body         request body (empty for GET)
         * @param callbackId   id echoed back to window.HermesCallback
         */
        @JavascriptInterface
        fun request(
            method: String,
            url: String,
            headersJson: String,
            body: String,
            callbackId: String
        ) {
            httpExecutor.execute {
                var ok = false
                var responseText = ""
                var statusCode = 0
                var connection: HttpURLConnection? = null

                try {
                    val verb = method.uppercase(Locale.US)
                    connection = URL(url).openConnection() as HttpURLConnection
                    connection.requestMethod = verb
                    connection.connectTimeout = 15_000
                    connection.readTimeout = 60_000
                    connection.instanceFollowRedirects = true

                    val headers = JSONObject(headersJson)
                    val keys = headers.keys()
                    while (keys.hasNext()) {
                        val name = keys.next()
                        connection.setRequestProperty(name, headers.getString(name))
                    }

                    if (body.isNotEmpty() && verb != "GET" && verb != "HEAD") {
                        connection.doOutput = true
                        connection.setRequestProperty(
                            "Content-Type",
                            connection.getRequestProperty("Content-Type") ?: "application/json; charset=utf-8"
                        )
                        connection.outputStream.use { stream ->
                            stream.write(body.toByteArray(Charsets.UTF_8))
                            stream.flush()
                        }
                    }

                    statusCode = connection.responseCode
                    val stream = if (statusCode in 200..299) connection.inputStream else connection.errorStream
                    responseText = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                    ok = statusCode in 200..299
                } catch (t: Throwable) {
                    statusCode = 0
                    val reason = t.message ?: "unknown error"
                    responseText = t.javaClass.simpleName + ": " + reason
                    Log.w("HermesBridge", "HTTP request failed", t)
                } finally {
                    connection?.disconnect()
                }

                // JSONObject.quote produces a safely escaped JS string literal.
                val script = "window.HermesCallback && window.HermesCallback(" +
                    JSONObject.quote(callbackId) + "," + ok + "," +
                    JSONObject.quote(responseText) + "," + statusCode + ");"

                webView.post {
                    if (!isFinishing && !isDestroyed) {
                        webView.evaluateJavascript(script, null)
                    }
                }
            }
        }
    }
}
