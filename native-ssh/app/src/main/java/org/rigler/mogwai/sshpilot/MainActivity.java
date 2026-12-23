package org.rigler.mogwai.sshpilot;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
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
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Test-only native screen; no browser bridge, shell or runtime installation. */
public final class MainActivity extends Activity {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private LinearLayout content;
    private TextView enrollment, status;
    private EditText user, hostKey;
    private Button copy, run;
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

        TextView title = text("Mogwai SSH", 26);
        title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        text("rigler.org · native pilot", 15);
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
            clipboard.setPrimaryClip(ClipData.newPlainText("Mogwai pilot public key", enrollmentLine));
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
        status = text("Preparing native SSH identity…", 15);
        status.setTypeface(Typeface.MONOSPACE);
        status.setTextIsSelectable(true);
        run.setOnClickListener(v -> runHostname());

        executor.execute(() -> {
            try {
                String line = pilot.enrollmentLine();
                onScreen(() -> {
                    enrollmentLine = line;
                    enrollment.setText(line);
                    copy.setEnabled(true);
                    run.setEnabled(true);
                    status.setText("Ready. Authorize the public key and paste the trusted host key.");
                });
            } catch (Exception e) {
                onScreen(() -> status.setText("Could not create device identity: " + safeError(e)));
            }
        });
    }

    private void runHostname() {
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
        status.setText("Connecting to rigler.org…\nPinned host: " + pin.fingerprint());
        executor.execute(() -> {
            try {
                String result = pilot.hostname(username, pin);
                // Retain only an explicitly supplied pin after a verified SSH session.
                settings.edit().putString("user", username)
                        .putString("hostKey", pin.publicLine()).apply();
                onScreen(() -> status.setText(result + "\nHost: " + pin.fingerprint()));
            } catch (Exception e) {
                onScreen(() -> status.setText("SSH failed: " + safeError(e)
                        + "\nCheck the authorized key, username and trusted host key."));
            } finally {
                onScreen(() -> run.setEnabled(true));
            }
        });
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
