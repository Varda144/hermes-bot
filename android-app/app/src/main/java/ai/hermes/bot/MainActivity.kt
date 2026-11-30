package ai.hermes.bot

import android.annotation.SuppressLint
import android.app.Activity
import android.os.Bundle
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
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
    private val apiKeyStore by lazy { ApiKeyStore(this) }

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

        /** Store the API key encrypted with an Android Keystore AES-GCM key. */
        @JavascriptInterface
        fun saveApiKey(value: String): Boolean = apiKeyStore.save(value)

        @JavascriptInterface
        fun clearApiKey() {
            apiKeyStore.clear()
        }

        @JavascriptInterface
        fun hasApiKey(): Boolean = apiKeyStore.hasKey()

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
                    // Attach credentials natively; the WebView never needs to read the secret.
                    if (!headers.has("Authorization")) {
                        val apiKey = apiKeyStore.read()
                        if (apiKey.isNotBlank()) {
                            connection.setRequestProperty("Authorization", "Bearer $apiKey")
                        }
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


/**
 * Small encrypted preference store for the Hermes bearer token.
 * The AES key is generated and retained by Android Keystore; only IV and
 * ciphertext are written to app-private SharedPreferences.
 */
private class ApiKeyStore(context: android.content.Context) {
    private val prefs = context.getSharedPreferences("hermes_secure_store", android.content.Context.MODE_PRIVATE)
    private val alias = "hermes_bot_api_key_v1"

    @Synchronized
    fun save(value: String): Boolean {
        return try {
            if (value.isBlank()) {
                clear()
                true
            } else {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
                val encrypted = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
                prefs.edit()
                    .putString("api_key_iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
                    .putString("api_key_ciphertext", Base64.encodeToString(encrypted, Base64.NO_WRAP))
                    .commit()
            }
        } catch (e: Exception) {
            Log.e("ApiKeyStore", "Could not securely store API key", e)
            false
        }
    }

    @Synchronized
    fun read(): String {
        return try {
            val ivText = prefs.getString("api_key_iv", null) ?: return ""
            val cipherText = prefs.getString("api_key_ciphertext", null) ?: return ""
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(
                Cipher.DECRYPT_MODE,
                getOrCreateKey(),
                GCMParameterSpec(128, Base64.decode(ivText, Base64.NO_WRAP))
            )
            String(cipher.doFinal(Base64.decode(cipherText, Base64.NO_WRAP)), Charsets.UTF_8)
        } catch (e: Exception) {
            Log.w("ApiKeyStore", "Could not decrypt stored API key", e)
            ""
        }
    }

    fun hasKey(): Boolean = prefs.contains("api_key_ciphertext")

    @Synchronized
    fun clear() {
        prefs.edit().remove("api_key_iv").remove("api_key_ciphertext").apply()
    }

    private fun getOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = keyStore.getKey(alias, null) as? SecretKey
        if (existing != null) return existing

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(
                alias,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build()
        )
        return generator.generateKey()
    }
}
