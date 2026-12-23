package org.rigler.mogwai.sshpilot;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;

/** A single, independently obtained OpenSSH public host key. No TOFU. */
final class HostPin {
    static final String HOST = "rigler.org";
    static final String TYPE = "ecdsa-sha2-nistp256";
    private final byte[] blob;

    private HostPin(byte[] blob) {
        this.blob = blob.clone();
    }

    static HostPin parse(String input) {
        String line = input.trim();
        if (line.length() > 4096 || line.contains("\n") || line.contains("\r")) {
            throw new IllegalArgumentException("Paste exactly one trusted public host key.");
        }
        String[] fields = line.split("[ \\t]+", 3);
        if (fields.length < 2 || !TYPE.equals(fields[0])) {
            throw new IllegalArgumentException("Use the server's ECDSA P-256 public host key.");
        }
        try {
            byte[] raw = Base64.getDecoder().decode(fields[1]);
            ByteBuffer reader = ByteBuffer.wrap(raw);
            if (!TYPE.equals(new String(readField(reader), StandardCharsets.US_ASCII))
                    || !"nistp256".equals(new String(readField(reader), StandardCharsets.US_ASCII))) {
                throw new IllegalArgumentException();
            }
            byte[] point = readField(reader);
            if (point.length != 65 || point[0] != 4 || reader.hasRemaining()) {
                throw new IllegalArgumentException();
            }
            return new HostPin(raw);
        } catch (IllegalArgumentException | java.nio.BufferUnderflowException e) {
            throw new IllegalArgumentException("Invalid ECDSA public host key.");
        }
    }

    private static byte[] readField(ByteBuffer reader) {
        int length = reader.getInt();
        if (length < 0 || length > 256 || length > reader.remaining()) {
            throw new IllegalArgumentException();
        }
        byte[] bytes = new byte[length];
        reader.get(bytes);
        return bytes;
    }

    String publicLine() {
        return TYPE + " " + Base64.getEncoder().encodeToString(blob);
    }

    byte[] knownHosts() {
        return (HOST + " " + publicLine() + "\n").getBytes(StandardCharsets.US_ASCII);
    }

    String fingerprint() {
        try {
            return "SHA256:" + Base64.getEncoder().withoutPadding()
                    .encodeToString(MessageDigest.getInstance("SHA-256").digest(blob));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
