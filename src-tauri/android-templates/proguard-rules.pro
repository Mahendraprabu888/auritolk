# AuriTolk Android R8 / ProGuard Keep Rules
# Required under AGP 8+ R8 Full Mode so reflection-instantiated ML Kit ComponentRegistrars
# and @JavascriptInterface methods are never stripped or obfuscated in release APKs.

-keep class com.auritolk.app.** { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Preserve Google ML Kit & Firebase ComponentRegistrars instantiated via reflection by MlKitInitProvider
-keep class com.google.firebase.components.ComponentRegistrar { *; }
-keep class * implements com.google.firebase.components.ComponentRegistrar {
    public <init>();
    public java.util.List getComponents();
}
-keep class com.google.firebase.components.** { *; }
-keep class com.google.mlkit.** { *; }
-keep class com.google.android.gms.internal.mlkit_** { *; }
-keep class com.google.android.datatransport.** { *; }

# Preserve all JNI native method signatures across ML Kit & Tauri
-keepclasseswithmembernames class * {
    native <methods>;
}
