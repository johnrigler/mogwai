package org.rigler.mogwai.sshpilot;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Native connection and read-only inbox; no WebView or shell. */
public final class MainActivity extends Activity {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private LinearLayout content;
    private TextView enrollment, status, messages;
    private EditText user, hostKey;
    private Button copy, run, inbox;
    private String enrollmentLine;
    private SshPilot pilot;
    private SharedPreferences settings;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        pilot = new SshPilot(getNoBackupFilesDir());
        settings = getPreferences(MODE_PRIVATE);
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(Color.rgb(245, 247, 250));
        content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        int padding = dp(20);
        content.setPadding(padding, padding, padding, padding);
        scroll.setOnApplyWindowInsetsListener((v, insets) -> {
            Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return insets;
        });
        scroll.addView(content);
        setContentView(scroll);

        TextView title = text("Mogwai", 26);
        title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        text("rigler.org · native SSH and mail", 15);
        button("Mogwai home").setOnClickListener(v -> openMogwai(false));
        button("Update app").setOnClickListener(v -> openMogwai(true));
        label("Unix username");
        user = edit(settings.getString("user", "john"), 1);
        user.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);

        label("Device identity");
        enrollment = text("Generating the device key…", 14);
        enrollment.setTypeface(Typeface.MONOSPACE);
        enrollment.setTextIsSelectable(true);
        copy = button("Copy restricted authorized_keys line");
        copy.setEnabled(false);
        copy.setOnClickListener(v -> {
            if (enrollmentLine == null) return;
            ClipboardManager clipboard = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            clipboard.setPrimaryClip(ClipData.newPlainText("Mogwai native public key", enrollmentLine));
            status.setText("Public enrollment line copied. Add it to your account's authorized_keys.");
        });

        label("Trusted server ECDSA public host key");
        hostKey = edit(settings.getString("hostKey", ""), 3);
        hostKey.setHint("ecdsa-sha2-nistp256 AAAA…");
        hostKey.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE
                | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        text("Obtain the host key through your existing trusted SSH connection before pasting it here.", 14);
        run = button("Run hostname");
        run.setEnabled(false);
        inbox = button("Refresh inbox (read only)");
        inbox.setEnabled(false);
        status = text("Preparing native SSH identity…", 15);
        status.setTypeface(Typeface.MONOSPACE);
        status.setTextIsSelectable(true);
        run.setOnClickListener(v -> connect(false));
        inbox.setOnClickListener(v -> connect(true));
        messages = text("", 16);
        messages.setTextIsSelectable(true);

        executor.execute(() -> {
            try {
                String line = pilot.enrollmentLine();
                onScreen(() -> {
                    enrollmentLine = line;
                    enrollment.setText(line);
                    copy.setEnabled(true);
                    run.setEnabled(true);
                    inbox.setEnabled(true);
                    status.setText("Ready. Authorize the public key and paste the trusted host key.");
                });
            } catch (Exception e) {
                onScreen(() -> status.setText("Could not create device identity: " + safeError(e)));
            }
        });
    }

    private void connect(boolean fetchInbox) {
        final String username;
        final HostPin pin;
        try {
            username = SshPilot.validateUser(user.getText().toString().trim());
            pin = HostPin.parse(hostKey.getText().toString());
        } catch (IllegalArgumentException e) {
            status.setText(e.getMessage());
            return;
        }
        run.setEnabled(false);
        inbox.setEnabled(false);
        messages.setText("");
        status.setText("Connecting to rigler.org…\nPinned host: " + pin.fingerprint());
        executor.execute(() -> {
            try {
                String result = fetchInbox ? formatInbox(pilot.inbox(username, pin)) : pilot.hostname(username, pin);
                // Retain only an explicitly supplied pin after a verified SSH session.
                settings.edit().putString("user", username)
                        .putString("hostKey", pin.publicLine()).apply();
                onScreen(() -> {
                    if (fetchInbox) {
                        status.setText("INBOX · read only\nHost: " + pin.fingerprint());
                        messages.setText(result);
                    } else status.setText(result + "\nHost: " + pin.fingerprint());
                });
            } catch (Exception e) {
                onScreen(() -> status.setText("SSH failed: " + safeError(e)
                        + "\nCheck the authorized key, username and trusted host key."));
            } finally {
                onScreen(() -> { run.setEnabled(true); inbox.setEnabled(true); });
            }
        });
    }

    private static String field(JSONObject row, String name) {
        String value = row.optString(name, "").replaceAll("[\\p{Cc}\\p{Cf}]", " ").trim();
        return value.substring(0, Math.min(value.length(), 500));
    }

    private static String formatInbox(String raw) throws Exception {
        JSONObject data = new JSONObject(raw);
        if (!"mogwai-inbox-v1".equals(data.optString("schema"))) {
            throw new IllegalStateException("Unexpected inbox response. Install the Mogwai server helper.");
        }
        int total = data.getInt("total");
        JSONArray rows = data.getJSONArray("messages");
        if (total < 0 || rows.length() > 40 || rows.length() > total) {
            throw new IllegalStateException("Invalid inbox response.");
        }
        StringBuilder result = new StringBuilder("Latest ").append(rows.length())
                .append(" of ").append(total).append(" messages\n\n");
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.getJSONObject(i);
            result.append(row.optBoolean("seen") ? "" : "● ").append(field(row, "subject"))
                  .append('\n').append(field(row, "from")).append('\n')
                  .append(field(row, "date")).append("\n\n");
        }
        return result.toString();
    }

    private void openMogwai(boolean update) {
        final String url = update
                ? "https://johnrigler.github.io/mogwai/app/?native-update=1"
                : "https://johnrigler.github.io/mogwai/app/";
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (android.content.ActivityNotFoundException e) {
            status.setText("Open " + url + " in your browser.");
        }
    }

    private void onScreen(Runnable action) {
        runOnUiThread(() -> {
            if (!isFinishing() && !isDestroyed()) action.run();
        });
    }

    private static String safeError(Exception e) {
        String message = e.getMessage();
        return message == null ? e.getClass().getSimpleName()
                : message.substring(0, Math.min(message.length(), 300));
    }

    private int dp(int n) {
        return Math.round(n * getResources().getDisplayMetrics().density);
    }

    private TextView text(String value, int size) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextColor(Color.rgb(31, 43, 57));
        view.setTextSize(size);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.bottomMargin = dp(12);
        content.addView(view, lp);
        return view;
    }

    private void label(String value) {
        TextView view = text(value, 15);
        view.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
    }

    private EditText edit(String value, int lines) {
        EditText view = new EditText(this);
        view.setText(value);
        view.setMinLines(lines);
        view.setTextSize(16);
        view.setSingleLine(lines == 1);
        content.addView(view, new LinearLayout.LayoutParams(-1, -2));
        return view;
    }

    private Button button(String value) {
        Button button = new Button(this);
        button.setText(value);
        button.setAllCaps(false);
        button.setMinHeight(dp(48));
        content.addView(button, new LinearLayout.LayoutParams(-1, -2));
        return button;
    }

    @Override protected void onDestroy() {
        executor.shutdownNow();
        super.onDestroy();
    }
}
