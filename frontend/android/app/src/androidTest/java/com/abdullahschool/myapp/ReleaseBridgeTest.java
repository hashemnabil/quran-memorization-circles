package com.abdullahschool.myapp;

import static org.junit.Assert.*;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.content.res.AssetFileDescriptor;
import android.view.KeyEvent;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Runs against the R8 release APK on an empty disposable emulator, never user data. */
public class ReleaseBridgeTest {
    public void releaseRetainsQuranDataAndDynamicNotificationResources(Instrumentation instrumentation) throws Exception {
        Context context = instrumentation.getTargetContext();
        assertEquals("com.abdullahschool.myapp", context.getPackageName());
        assertEquals(0, context.getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE);
        assertEquals(0, context.getAssets().list("public/mushaf/fonts").length);
        JSONObject fonts;
        try (InputStream manifest = context.getAssets().open("public/mushaf/android-assets.json");
             ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            for (int read; (read = manifest.read(buffer)) != -1; ) {
                bytes.write(buffer, 0, read);
            }
            fonts = new JSONObject(new String(bytes.toByteArray(), StandardCharsets.UTF_8)).getJSONObject("fonts");
        }
        assertEquals(604, fonts.length());
        for (int page = 1; page <= 604; page++) {
            assertTrue(fonts.getString(String.valueOf(page)).matches("[a-f0-9]{64}"));
            try (InputStream data = context.getAssets().open("public/mushaf/" + page + ".json")) {
                assertTrue(data.read() >= 0);
            }
        }
        for (String sound : new String[]{"calm", "electronic", "clear", "school", "soft", "bright", "pulse"}) {
            assertNotEquals("Missing dynamic sound: " + sound, 0,
                context.getResources().getIdentifier("school_" + sound, "raw", context.getPackageName()));
        }
        for (String adhan : new String[]{"nasser-alqatami", "islam-sobhi", "omar-hisham"}) {
            String path = "public/sounds/adhan-" + adhan + ".ogg";
            try (AssetFileDescriptor recording = context.getAssets().openFd(path);
                 InputStream stream = recording.createInputStream()) {
                assertTrue("Missing audio data: " + adhan, recording.getLength() > 44);
                assertEquals('O', stream.read()); assertEquals('g', stream.read());
                assertEquals('g', stream.read()); assertEquals('S', stream.read());
            }
        }
    }

    public void optimizedReleaseRegistersPluginsAndPersistsThroughNativeBridgeOffline(Instrumentation instrumentation) throws Exception {
        MainActivity activity = (MainActivity) instrumentation.startActivitySync(new Intent(instrumentation.getTargetContext(), MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            instrumentation.runOnMainSync(() -> {
                for (String id : new String[]{"App", "CapacitorHttp", "Filesystem", "LocalNotifications", "Network", "Preferences", "PushNotifications", "Share", "SecureStorage", "SchoolNotifications", "DeviceSecurity", "SchoolAppearance"}) {
                    PluginHandle plugin = activity.getBridge().getPlugin(id);
                    assertNotNull("Missing plugin " + id, plugin);
                    assertNotNull("R8 removed metadata for " + id, plugin.getPluginClass().getAnnotation(CapacitorPlugin.class));
                    assertFalse("R8 removed methods for " + id, plugin.getMethods().isEmpty());
                }
            });
            String script = "window.__releaseSmoke='pending'; (async()=>{try {"
                + "const c=window.Capacitor; await c.nativePromise('Preferences','set',{key:'release-smoke',value:'saved-offline'});"
                + "const r=await c.nativePromise('Preferences','get',{key:'release-smoke'}); if(r.value!=='saved-offline')throw Error('storage');"
                + "await c.nativePromise('Preferences','remove',{key:'release-smoke'});"
                + "await c.nativePromise('SecureStorage','internalSetItem',{prefixedKey:'release-smoke',data:'test-session'});"
                + "const secure=await c.nativePromise('SecureStorage','internalGetItem',{prefixedKey:'release-smoke'});if(secure.data!=='test-session')throw Error('secure-storage');"
                + "await c.nativePromise('SecureStorage','internalRemoveItem',{prefixedKey:'release-smoke'});"
                + "await c.nativePromise('DeviceSecurity','available',{});"
                + "const request=indexedDB.open('release-smoke',1); request.onupgradeneeded=()=>request.result.createObjectStore('records');"
                + "const db=await new Promise((ok,fail)=>{request.onsuccess=()=>ok(request.result);request.onerror=fail});"
                + "await new Promise((ok,fail)=>{const tx=db.transaction('records','readwrite');tx.objectStore('records').put({name:'offline-test'},'student');tx.oncomplete=ok;tx.onerror=fail});"
                + "db.close();const reopen=indexedDB.open('release-smoke',1);const saved=await new Promise((ok,fail)=>{reopen.onsuccess=()=>ok(reopen.result);reopen.onerror=fail});"
                + "const read=saved.transaction('records').objectStore('records').get('student');const record=await new Promise((ok,fail)=>{read.onsuccess=()=>ok(read.result);read.onerror=fail});"
                + "if(record.name!=='offline-test')throw Error('local-data');saved.close();window.__releaseSmoke='ok';}catch(e){window.__releaseSmoke='failed:'+e.message}})();";
            // Wait for the bundled WebView/bridge, without requiring a server login.
            for (int attempt = 0; attempt < 60; attempt++) {
                if (evaluate(instrumentation, activity, "typeof window.Capacitor?.nativePromise").equals("\"function\"")) break;
                Thread.sleep(250);
            }
            evaluate(instrumentation, activity, script);
            String result = "";
            for (int attempt = 0; attempt < 60; attempt++) {
                result = evaluate(instrumentation, activity, "window.__releaseSmoke");
                if (!result.equals("\"pending\"")) break;
                Thread.sleep(250);
            }
            assertEquals("Native bridge/local persistence failed: " + result, "\"ok\"", result);
        } finally { instrumentation.runOnMainSync(activity::finish); }
    }

    public void loginUsesHardwareEnterAndImeActions(Instrumentation instrumentation) throws Exception {
        MainActivity activity = (MainActivity) instrumentation.startActivitySync(new Intent(
            instrumentation.getTargetContext(), MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            awaitWebValue(instrumentation, activity, "document.readyState", "\"complete\"");
            awaitWebValue(instrumentation, activity, "!!document.getElementById('video-login-username')", "true");
            evaluate(instrumentation, activity, "document.documentElement.dataset.smokeReloading = '1'; "
                + "localStorage.removeItem('qc.onboarding.completed'); location.reload()");
            awaitWebValue(instrumentation, activity,
                "document.readyState === 'complete' && document.documentElement.dataset.smokeReloading !== '1'", "true");
            // The app opens login directly. The optional welcome guide still uses these bundled photos.
            for (int photo : new int[]{6, 7, 2, 5}) {
                awaitWelcomePhoto(instrumentation, activity, photo);
            }
            awaitWebValue(instrumentation, activity,
                "(() => { const photo = document.querySelector('.school-login-photo'); "
                + "if (!photo?.naturalWidth) return false; "
                + "const mobile = matchMedia('(max-width: 640px)').matches; "
                + "const file = mobile ? 'login-background-mobile.webp' : 'login-background.webp'; "
                + "return new URL(photo.currentSrc).pathname === '/onboarding/' + file "
                + "&& photo.naturalWidth === (mobile ? 1000 : 1440); })()", "true");
            instrumentation.runOnMainSync(() -> activity.getBridge().getWebView().requestFocus());
            evaluate(instrumentation, activity, "const username=document.getElementById('video-login-username');username.value='keyboard-smoke';username.focus()");
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_ENTER);
            awaitWebValue(instrumentation, activity, "document.activeElement.id", "\"video-login-password\"");
            evaluate(instrumentation, activity, "document.querySelector('.school-login-edit').click()");
            awaitWebValue(instrumentation, activity, "document.activeElement.id", "\"video-login-username\"");
            editorAction(instrumentation, activity, EditorInfo.IME_ACTION_NEXT);
            awaitWebValue(instrumentation, activity, "document.activeElement.id", "\"video-login-password\"");
            assertEquals("null", evaluate(instrumentation, activity, "document.querySelector('.school-login-form [role=alert]')?.textContent"));
            // Autofill/IME completion must not authenticate without an explicit tap.
            editorAction(instrumentation, activity, EditorInfo.IME_ACTION_DONE);
            assertEquals("null", evaluate(instrumentation, activity,
                "document.querySelector('.school-login-form [role=alert]')?.textContent"));
            evaluate(instrumentation, activity,
                "document.querySelector('.school-login-form').requestSubmit()");
            assertEquals("null", evaluate(instrumentation, activity,
                "document.querySelector('.school-login-form [role=alert]')?.textContent"));
            evaluate(instrumentation, activity,
                "document.querySelector('.school-login-action').click()");
            awaitWebValue(instrumentation, activity,
                "document.querySelector('.school-login-form [role=alert]')?.textContent === 'أدخل كلمة المرور'", "true");
        } finally { instrumentation.runOnMainSync(activity::finish); }
    }

    private void awaitWelcomePhoto(Instrumentation instrumentation, MainActivity activity, int photo) throws Exception {
        awaitWebValue(instrumentation, activity,
            "(() => { const url = '/onboarding/school-" + photo + ".webp'; "
            + "const images = window.__smokeWelcomePhotos ??= {}; "
            + "if (!images[url]) { images[url] = new Image(); images[url].src = url; } "
            + "const image = images[url]; if (!image.naturalWidth) return null; "
            + "return new URL(image.currentSrc).pathname + ':' + image.naturalWidth; })()",
            "\"/onboarding/school-" + photo + ".webp:" + (photo >= 6 ? 1280 : 1600) + "\"");
    }

    private void editorAction(Instrumentation instrumentation, MainActivity activity, int action) {
        instrumentation.runOnMainSync(() -> {
            EditorInfo info = new EditorInfo();
            InputConnection connection = activity.getBridge().getWebView().onCreateInputConnection(info);
            assertNotNull("Missing WebView input connection", connection);
            assertEquals("Unexpected keyboard action hint", action, info.imeOptions & EditorInfo.IME_MASK_ACTION);
            assertTrue("WebView rejected editor action", connection.performEditorAction(action));
        });
    }

    private void awaitWebValue(Instrumentation instrumentation, MainActivity activity, String script, String expected) throws Exception {
        String value = "";
        for (int attempt = 0; attempt < 60; attempt++) {
            value = evaluate(instrumentation, activity, script);
            if (expected.equals(value)) return;
            Thread.sleep(250);
        }
        assertEquals(script, expected, value);
    }

    private String evaluate(Instrumentation instrumentation, MainActivity activity, String script) throws Exception {
        CountDownLatch finished = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>("");
        instrumentation.runOnMainSync(() -> activity.getBridge().getWebView().evaluateJavascript(script, value -> {
            result.set(value); finished.countDown();
        }));
        assertTrue("WebView did not respond", finished.await(10, TimeUnit.SECONDS));
        return result.get();
    }
}
