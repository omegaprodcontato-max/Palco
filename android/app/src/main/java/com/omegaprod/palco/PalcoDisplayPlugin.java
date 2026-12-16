package com.omegaprod.palco;

import android.app.Presentation;
import android.content.Context;
import android.hardware.display.DisplayManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Display;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.TextView;
import android.graphics.Color;
import android.view.Gravity;
import android.graphics.Point;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** Mostra a tela de apresentação em uma tela externa (HDMI / USB-C / Miracast) via android.app.Presentation. */
@CapacitorPlugin(name = "PalcoDisplay")
public class PalcoDisplayPlugin extends Plugin {
    private DisplayManager dm;
    private Presentation presentation;
    private WebView web;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final List<Presentation> idPres = new ArrayList<>();

    private final DisplayManager.DisplayListener listener = new DisplayManager.DisplayListener() {
        @Override public void onDisplayAdded(int id) { changed(); }
        @Override public void onDisplayRemoved(int id) {
            if (presentation != null && presentation.getDisplay().getDisplayId() == id) teardown();
            changed();
        }
        @Override public void onDisplayChanged(int id) { }
    };

    @Override
    public void load() {
        dm = (DisplayManager) getContext().getSystemService(Context.DISPLAY_SERVICE);
        dm.registerDisplayListener(listener, ui);
    }

    @Override
    protected void handleOnDestroy() {
        if (dm != null) dm.unregisterDisplayListener(listener);
        ui.post(this::teardown);
    }

    private Display[] externals() {
        Display[] d = dm.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION);
        return d == null ? new Display[0] : d;
    }

    private void changed() {
        JSObject o = new JSObject();
        o.put("count", externals().length);
        notifyListeners("displaysChanged", o);
    }

    @PluginMethod
    public void list(PluginCall call) {
        JSArray arr = new JSArray();
        for (Display d : externals()) {
            JSObject o = new JSObject();
            Point p = new Point();
            d.getRealSize(p);
            o.put("id", String.valueOf(d.getDisplayId()));
            o.put("name", d.getName());
            o.put("width", p.x);
            o.put("height", p.y);
            arr.put(o);
        }
        JSObject r = new JSObject();
        r.put("displays", arr);
        call.resolve(r);
    }

    @PluginMethod
    public void open(final PluginCall call) {
        final String id = call.getString("id", "");
        getActivity().runOnUiThread(() -> {
            try {
                Display target = null;
                Display[] ex = externals();
                for (Display d : ex) if (String.valueOf(d.getDisplayId()).equals(id)) target = d;
                if (target == null && ex.length > 0) target = ex[0];
                if (target == null) { call.reject("Nenhuma tela externa conectada"); return; }
                teardown();
                presentation = new AudiencePresentation(getActivity(), target);
                presentation.show();
                call.resolve();
            } catch (Exception e) {
                call.reject("Não foi possível abrir a tela externa: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void close(PluginCall call) {
        getActivity().runOnUiThread(() -> { teardown(); call.resolve(); });
    }

    @PluginMethod
    public void send(final PluginCall call) {
        final String json = call.getString("json");
        if (json == null) { call.reject("json ausente"); return; }
        getActivity().runOnUiThread(() -> {
            if (web != null) {
                web.evaluateJavascript("window.__palcoRecv && window.__palcoRecv(" + JSONObject.quote(json) + ")", null);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void identify(final PluginCall call) {
        getActivity().runOnUiThread(() -> {
            int i = 0;
            for (Display d : externals()) {
                i++;
                final int n = i;
                Presentation p = new Presentation(getActivity(), d) {
                    @Override protected void onCreate(Bundle b) {
                        super.onCreate(b);
                        TextView t = new TextView(getContext());
                        t.setText(String.valueOf(n)); t.setTextSize(160); t.setTextColor(Color.WHITE);
                        t.setBackgroundColor(Color.argb(204, 0, 0, 0)); t.setGravity(Gravity.CENTER);
                        setContentView(t);
                    }
                };
                try { p.show(); idPres.add(p); } catch (Exception ignored) { }
            }
            ui.postDelayed(() -> { for (Presentation p : idPres) { try { p.dismiss(); } catch (Exception ignored) { } } idPres.clear(); }, 2500);
            call.resolve();
        });
    }

    private void teardown() {
        if (presentation != null) { try { presentation.dismiss(); } catch (Exception ignored) { } presentation = null; }
        if (web != null) { try { web.destroy(); } catch (Exception ignored) { } web = null; }
    }

    private class Bridge {
        @JavascriptInterface
        public void post(String json) {
            JSObject o = new JSObject();
            o.put("json", json);
            notifyListeners("display", o);
        }
    }

    private class AudiencePresentation extends Presentation {
        AudiencePresentation(Context ctx, Display d) { super(ctx, d); }

        @Override
        protected void onCreate(Bundle saved) {
            super.onCreate(saved);
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            WebView w = new WebView(getContext());
            w.setBackgroundColor(Color.BLACK);
            WebSettings s = w.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setAllowFileAccess(true);
            s.setMediaPlaybackRequiresUserGesture(false);
            w.addJavascriptInterface(new Bridge(), "PalcoBridge");
            w.setLayoutParams(new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            setContentView(w);
            web = w;
            w.loadUrl("file:///android_asset/public/index.html?view=audience&via=native");
        }
    }
}
