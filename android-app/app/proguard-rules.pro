# Keep the JavaScript bridge intact if minification is ever enabled.
-keepclassmembers class ai.hermes.bot.MainActivity$HermesBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
