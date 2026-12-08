package in.asif.wascheduler;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import androidx.annotation.NonNull;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "OpenExternal")
public class OpenExternalPlugin extends Plugin {

    public static boolean isExternal(@NonNull Uri uri) {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase();
        if (scheme.equals("whatsapp")
                || scheme.equals("sms")
                || scheme.equals("smsto")
                || scheme.equals("mms")
                || scheme.equals("mmsto")
                || scheme.equals("tel")
                || scheme.equals("mailto")
                || scheme.equals("intent")
                || scheme.equals("geo")) {
            return true;
        }
        if (scheme.equals("https") || scheme.equals("http")) {
            return host.equals("wa.me")
                    || host.endsWith(".wa.me")
                    || host.equals("api.whatsapp.com")
                    || host.equals("web.whatsapp.com")
                    || host.equals("www.whatsapp.com")
                    || host.equals("chat.whatsapp.com")
                    || host.equals("whatsapp.com");
        }
        return false;
    }

    public static boolean launch(@NonNull Context ctx, @NonNull Uri uri) {
        try {
            Intent intent;
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
            if (scheme.equals("intent")) {
                intent = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME);
            } else if (scheme.equals("sms")
                    || scheme.equals("smsto")
                    || scheme.equals("mms")
                    || scheme.equals("mmsto")) {
                intent = new Intent(Intent.ACTION_SENDTO, uri);
            } else {
                intent = new Intent(Intent.ACTION_VIEW, uri);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            return true;
        } catch (ActivityNotFoundException e) {
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("url is required");
            return;
        }
        Uri uri = Uri.parse(url);
        if (!isExternal(uri)) {
            call.reject("unsupported url");
            return;
        }
        if (!launch(getContext(), uri)) {
            call.reject("no app can open this link");
            return;
        }
        call.resolve();
    }
}
