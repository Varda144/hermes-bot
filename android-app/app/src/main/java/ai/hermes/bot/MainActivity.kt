package ai.hermes.bot

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.util.Base64
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.io.BufferedReader
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import javax.crypto.Cipher

/**
 * Native host for the WebView UI. Provides:
 *  - request(...)  : bounded HTTP request, callback via window.HermesCallback
 *  - stream(...)   : SSE stream, lines via window.HermesStreamChunk
 *  - secureSet/Get : Android Keystore-backed secret storage
 *  - speak/stopSpeech, listen/stopListen, pickFile, notify, share, copy
 */
class MainActivity : Activity(), TextToSpeech.OnInitListener {

    private lateinit var webView: WebView
    private val httpExecutor = Executors.newFixedThreadPool(4)
    private val activeStreams = ConcurrentHashMap<String, HttpURLConnection>()
    private val cancelledStreams = ConcurrentHashMap.newKeySet<String>()
    private val securePrefs: SharedPreferences by lazy { getSharedPreferences("hermes_secure", Context.MODE_PRIVATE) }
    private var keyPair: KeyPair? = null
    private var tts: TextToSpeech? = null
    private var recognizer: SpeechRecognizer? = null
    private var voiceCallbackId: String? = null
    private var fileCallbackId: String? = null
    private var stackDepth = 1

    companion object {
        private const val REQ_RECORD_AUDIO = 71
        private const val REQ_PICK_FILE = 72
        private const val CHANNEL_ID = "hermes_activity"
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        initKeystore()
        tts = TextToSpeech(this, this)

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

    override fun onInit(status: Int) {
        if (status != TextToSpeech.SUCCESS) Log.w("HermesTTS", "init failed: $status")
        else tts?.setLanguage(Locale.getDefault())
    }

    @Suppress("MissingSuperCall", "DEPRECATION")
    override fun onBackPressed() {
        if (stackDepth > 1) webView.evaluateJavascript("window.HermesBack && window.HermesBack()", null)
        else super.onBackPressed()
    }

    override fun onPause() {
        cancelAllStreams()
        stopSpeech()
        stopListen()
        webView.onPause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
    }

    override fun onDestroy() {
        cancelAllStreams()
        httpExecutor.shutdownNow()
        tts?.shutdown()
        recognizer?.destroy()
        webView.destroy()
        super.onDestroy()
    }

    /* ------------------------------------------------------------- keystore */

    private fun initKeystore() {
        try {
            val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            val alias = "hermes_api_key"
            keyPair = if (ks.containsAlias(alias)) {
                val entry = ks.getEntry(alias, null) as? KeyStore.PrivateKeyEntry
                if (entry != null) KeyPair(entry.certificate.publicKey, entry.privateKey) else generateKey(ks, alias)
            } else generateKey(ks, alias)
        } catch (t: Throwable) {
            Log.w("HermesKeystore", "unavailable; falling back to plain prefs", t)
            keyPair = null
        }
    }

    private fun generateKey(ks: KeyStore, alias: String): KeyPair {
        val spec = android.security.keystore.KeyGenParameterSpec.Builder(
            alias, android.security.keystore.KeyProperties.PURPOSE_ENCRYPT or android.security.keystore.KeyProperties.PURPOSE_DECRYPT
        ).setBlockModes(android.security.keystore.KeyProperties.BLOCK_MODE_ECB)
            .setEncryptionPaddings(android.security.keystore.KeyProperties.ENCRYPTION_PADDING_RSA_PKCS1)
            .build()
        val gen = KeyPairGenerator.getInstance(android.security.keystore.KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore")
        gen.initialize(spec)
        val pair = gen.generateKeyPair()
        ks.setKeyEntry(alias, pair.private, null, arrayOf(ks.getCertificate(alias)))
        return pair
    }

    private fun encrypt(plain: String): String {
        val kp = keyPair ?: return "plain:" + Base64.encodeToString(plain.toByteArray(), Base64.NO_WRAP)
        val cipher = Cipher.getInstance("RSA/ECB/PKCS1Padding")
        cipher.init(Cipher.ENCRYPT_MODE, kp.public)
        return Base64.encodeToString(cipher.doFinal(plain.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)
    }

    private fun decrypt(stored: String): String {
        if (stored.startsWith("plain:")) {
            return String(Base64.decode(stored.removePrefix("plain:"), Base64.NO_WRAP), Charsets.UTF_8)
        }
        val kp = keyPair ?: return ""
        return try {
            val cipher = Cipher.getInstance("RSA/ECB/PKCS1Padding")
            cipher.init(Cipher.DECRYPT_MODE, kp.private)
            String(cipher.doFinal(Base64.decode(stored, Base64.NO_WRAP)), Charsets.UTF_8)
        } catch (t: Throwable) { "" }
    }

    /* ----------------------------------------------------------- JS helpers */

    private fun js(vararg parts: Any) {
        val script = StringBuilder()
        parts.forEach { script.append(if (it is String) it else it.toString()) }
        webView.post {
            if (!isFinishing && !isDestroyed) webView.evaluateJavascript(script.toString(), null)
        }
    }

    private fun callJs(name: String, vararg args: Any) {
        val script = StringBuilder("window.").append(name).append(" && window.").append(name).append("(")
        args.forEachIndexed { i, a ->
            if (i > 0) script.append(',')
            when (a) {
                is String -> script.append(JSONObject.quote(a))
                is Boolean -> script.append(a)
                is Number -> script.append(a)
                else -> script.append(JSONObject.quote(a.toString()))
            }
        }
        script.append(");")
        js(script.toString())
    }

    private fun cancelAllStreams() {
        cancelledStreams.addAll(activeStreams.keys)
        activeStreams.values.forEach { try { it.disconnect() } catch (t: Throwable) {} }
        activeStreams.clear()
    }

    /* -------------------------------------------------------------- bridge */

    inner class HermesBridge {

        @JavascriptInterface
        fun setStackDepth(depth: Int) { stackDepth = if (depth > 0) depth else 1 }

        @JavascriptInterface
        fun request(method: String, url: String, headersJson: String, body: String, callbackId: String) {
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
                        connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)); it.flush() }
                    }
                    statusCode = connection.responseCode
                    val stream = if (statusCode in 200..299) connection.inputStream else connection.errorStream
                    responseText = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                    ok = statusCode in 200..299
                } catch (t: Throwable) {
                    statusCode = 0
                    responseText = t.javaClass.simpleName + ": " + (t.message ?: "unknown error")
                    Log.w("HermesBridge", "HTTP failed", t)
                } finally { connection?.disconnect() }
                callJs("HermesCallback", callbackId, ok, responseText, statusCode)
            }
        }

        /** Stream raw SSE lines to JS; JS parses frames. */
        @JavascriptInterface
        fun stream(id: String, method: String, url: String, headersJson: String, body: String) {
            cancelledStreams.remove(id)
            httpExecutor.execute {
                var connection: HttpURLConnection? = null
                var status = 0
                try {
                    connection = URL(url).openConnection() as HttpURLConnection
                    connection.requestMethod = method.uppercase(Locale.US)
                    connection.connectTimeout = 15_000
                    connection.readTimeout = 0 // streams may be idle while the agent thinks
                    connection.setRequestProperty("Accept", "text/event-stream")
                    val headers = JSONObject(headersJson)
                    val keys = headers.keys()
                    while (keys.hasNext()) {
                        val name = keys.next()
                        connection.setRequestProperty(name, headers.getString(name))
                    }
                    connection.doOutput = true
                    connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)); it.flush() }
                    status = connection.responseCode
                    activeStreams[id] = connection
                    if (status !in 200..299) {
                        callJs("HermesStreamChunk", id, "", false, true, status)
                        return@execute
                    }
                    val reader = connection.inputStream.bufferedReader(Charsets.UTF_8)
                    reader.use { br: BufferedReader ->
                        var line: String?
                        while (!cancelledStreams.contains(id)) {
                            line = br.readLine() ?: break
                            callJs("HermesStreamChunk", id, line + "\n", false, false, status)
                        }
                    }
                    callJs("HermesStreamChunk", id, "", true, false, status)
                } catch (t: Throwable) {
                    Log.w("HermesBridge", "stream failed", t)
                    callJs("HermesStreamChunk", id, "", true, true, status)
                } finally {
                    activeStreams.remove(id)
                    cancelledStreams.remove(id)
                    connection?.disconnect()
                }
            }
        }

        @JavascriptInterface
        fun cancelStream(id: String) {
            cancelledStreams.add(id)
            activeStreams.remove(id)?.let { try { it.disconnect() } catch (t: Throwable) {} }
        }

        @JavascriptInterface
        fun secureSet(key: String, value: String) {
            securePrefs.edit().putString(key, encrypt(value)).apply()
        }

        @JavascriptInterface
        fun secureGet(key: String, callbackId: String) {
            val stored = securePrefs.getString(key, "") ?: ""
            callJs("HermesSecureCallback", callbackId, decrypt(stored))
        }

        @JavascriptInterface
        fun speak(text: String) {
            tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, UUID.randomUUID().toString())
        }

        @JavascriptInterface
        fun stopSpeech() { stopSpeech() }

        @JavascriptInterface
        fun listen(callbackId: String) {
            voiceCallbackId = callbackId
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_RECORD_AUDIO)
                return
            }
            startListening()
        }

        @JavascriptInterface
        fun stopListen() { stopListen() }

        @JavascriptInterface
        fun pickFile(callbackId: String) {
            fileCallbackId = callbackId
            val intent = Intent(Intent.ACTION_GET_CONTENT).apply { type = "*/*"; addCategory(Intent.CATEGORY_OPENABLE) }
            startActivityForResult(Intent.createChooser(intent, "Attach file"), REQ_PICK_FILE)
        }

        @JavascriptInterface
        fun notify(title: String, text: String) {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                manager.createNotificationChannel(
                    NotificationChannel(CHANNEL_ID, "Hermes activity", NotificationManager.IMPORTANCE_DEFAULT)
                )
            }
            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                Notification.Builder(this@MainActivity, CHANNEL_ID)
            else @Suppress("DEPRECATION") Notification.Builder(this@MainActivity)
            val notification = builder.setContentTitle(title).setContentText(text)
                .setSmallIcon(android.R.drawable.stat_notify_chat).setAutoCancel(true).build()
            manager.notify(System.currentTimeMillis().toInt(), notification)
        }

        @JavascriptInterface
        fun share(text: String) {
            val intent = Intent(Intent.ACTION_SEND).apply { type = "text/plain"; putExtra(Intent.EXTRA_TEXT, text) }
            startActivity(Intent.createChooser(intent, "Share"))
        }

        @JavascriptInterface
        fun copy(text: String) {
            val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            clipboard.setPrimaryClip(ClipData.newPlainText("Hermes", text))
        }
    }

    /* --------------------------------------------------------------- voice */

    private fun startListening() {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            voiceCallbackId?.let { callJs("HermesVoiceResult", it, "", "Speech recognition unavailable") }
            voiceCallbackId = null
            return
        }
        recognizer?.destroy()
        recognizer = SpeechRecognizer.createSpeechRecognizer(this)
        recognizer?.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onError(error: Int) {
                voiceCallbackId?.let { callJs("HermesVoiceResult", it, "", "Recognition error: $error") }
                voiceCallbackId = null
            }
            override fun onResults(results: Bundle?) {
                val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: ""
                voiceCallbackId?.let { callJs("HermesVoiceResult", it, text, "") }
                voiceCallbackId = null
            }
            override fun onPartialResults(partialResults: Bundle?) {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toString())
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        }
        recognizer?.startListening(intent)
    }

    private fun stopListen() {
        recognizer?.stopListening()
        recognizer?.destroy()
        recognizer = null
    }

    private fun stopSpeech() { tts?.stop() }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_RECORD_AUDIO) {
            if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) startListening()
            else {
                voiceCallbackId?.let { callJs("HermesVoiceResult", it, "", "Microphone permission denied") }
                voiceCallbackId = null
            }
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_PICK_FILE) return
        val id = fileCallbackId
        fileCallbackId = null
        if (id == null) return
        val uri: Uri? = if (resultCode == RESULT_OK) data?.data else null
        if (uri == null) { callJs("HermesFileResult", id, "", "", "No file selected"); return }
        try {
            val name = contentResolver.query(uri, null, null, null, null)?.use { c ->
                val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0 && c.moveToFirst()) c.getString(idx) else "attachment"
            } ?: "attachment"
            val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: ByteArray(0)
            val encoded = Base64.encodeToString(bytes, Base64.NO_WRAP)
            callJs("HermesFileResult", id, name, encoded, "")
        } catch (t: Throwable) {
            callJs("HermesFileResult", id, "", "", "Read failed: ${t.message}")
        }
    }
}
