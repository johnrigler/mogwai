package org.rigler.mogwai.sshpilot;

import android.system.Os;
import com.jcraft.jsch.ChannelExec;
import com.jcraft.jsch.JSch;
import com.jcraft.jsch.KeyPair;
import com.jcraft.jsch.Session;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.concurrent.TimeUnit;

/** Private-key operations and exactly one permitted SSH command. */
final class SshPilot {
    static final String RESTRICTIONS = "restrict,command=\"/bin/hostname\" ";
    private final File keyFile;

    SshPilot(File noBackupDir) {
        keyFile = new File(noBackupDir, "mogwai-hostname-ecdsa");
    }

    String enrollmentLine() throws Exception {
        synchronized (SshPilot.class) {
            return loadOrCreateEnrollment();
        }
    }

    private String loadOrCreateEnrollment() throws Exception {
        JSch jsch = new JSch();
        if (!keyFile.exists()) {
            KeyPair pair = KeyPair.genKeyPair(jsch, KeyPair.ECDSA, 256);
            File temp = File.createTempFile("ssh-key-", ".tmp", keyFile.getParentFile());
            try {
                Os.chmod(temp.getAbsolutePath(), 0600);
                try (OutputStream stream = Files.newOutputStream(temp.toPath())) {
                    pair.writePrivateKey(stream);
                }
                // JSch's legacy writer can report failures via its logger.
                // Verify the serialized identity before replacing any state.
                KeyPair check = KeyPair.load(jsch, temp.getAbsolutePath());
                try {
                    if (!java.util.Arrays.equals(pair.getPublicKeyBlob(), check.getPublicKeyBlob())) {
                        throw new IllegalStateException("Device key serialization failed.");
                    }
                } finally {
                    check.dispose();
                }
                Files.move(temp.toPath(), keyFile.toPath(), StandardCopyOption.ATOMIC_MOVE);
            } finally {
                pair.dispose();
                Files.deleteIfExists(temp.toPath());
            }
        }
        KeyPair pair = KeyPair.load(jsch, keyFile.getAbsolutePath());
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            pair.writePublicKey(out, "mogwai-ssh-pilot");
            String key = out.toString(StandardCharsets.US_ASCII.name()).trim();
            if (!key.startsWith(HostPin.TYPE + " ")) {
                throw new IllegalStateException("Unexpected pilot key algorithm.");
            }
            return RESTRICTIONS + key;
        } finally {
            pair.dispose();
        }
    }

    static String validateUser(String user) {
        if (!user.matches("[a-z][a-z0-9_-]{0,31}")) {
            throw new IllegalArgumentException("Enter a valid rigler.org Unix username.");
        }
        return user;
    }

    String hostname(String user, HostPin pin) throws Exception {
        validateUser(user);
        if (!keyFile.isFile()) {
            throw new IllegalStateException("Generate the device key first.");
        }
        JSch jsch = new JSch();
        Session session = null;
        ChannelExec channel = null;
        try {
            jsch.setKnownHosts(new ByteArrayInputStream(pin.knownHosts()));
            jsch.addIdentity(keyFile.getAbsolutePath());
            session = jsch.getSession(user, HostPin.HOST, 22);
            session.setConfig("StrictHostKeyChecking", "yes");
            session.setConfig("PreferredAuthentications", "publickey");
            // Select the explicitly pinned key and widely supported native JCE algorithms.
            session.setConfig("server_host_key", HostPin.TYPE);
            session.setConfig("kex", "ecdh-sha2-nistp256");
            session.setConfig("PubkeyAcceptedAlgorithms", HostPin.TYPE);
            session.setTimeout(8000);
            session.connect(8000);
            channel = (ChannelExec) session.openChannel("exec");
            channel.setCommand("hostname");
            channel.setInputStream(null);
            LimitedOutput stdout = new LimitedOutput();
            LimitedOutput stderr = new LimitedOutput();
            channel.setOutputStream(stdout);
            channel.setErrStream(stderr);
            channel.connect(5000);
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
            while (!channel.isClosed() && System.nanoTime() < deadline) {
                Thread.sleep(50);
            }
            if (!channel.isClosed()) {
                throw new IllegalStateException("Hostname command timed out.");
            }
            return "Exit " + channel.getExitStatus() + "\n" + stdout.text()
                    + (stderr.text().isEmpty() ? "" : "\n" + stderr.text());
        } finally {
            if (channel != null) channel.disconnect();
            if (session != null) session.disconnect();
            jsch.removeAllIdentity();
        }
    }

    /** Bound output even if a remote process sends more than expected. */
    private static final class LimitedOutput extends OutputStream {
        private static final int LIMIT = 4096;
        private final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        private boolean truncated;
        @Override public synchronized void write(int value) {
            if (bytes.size() < LIMIT) bytes.write(value);
            else truncated = true;
        }
        @Override public synchronized void write(byte[] value, int off, int len) {
            int take = Math.min(len, LIMIT - bytes.size());
            bytes.write(value, off, take);
            if (take < len) truncated = true;
        }
        synchronized String text() {
            return new String(bytes.toByteArray(), StandardCharsets.UTF_8).trim()
                    + (truncated ? "\n[output truncated]" : "");
        }
    }
}
