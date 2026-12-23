package org.rigler.mogwai.sshpilot;

import org.junit.Test;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import static org.junit.Assert.*;

public class HostPinTest {
    private String fixture() {
        byte[] type = HostPin.TYPE.getBytes(StandardCharsets.US_ASCII);
        byte[] curve = "nistp256".getBytes(StandardCharsets.US_ASCII);
        byte[] point = new byte[65];
        point[0] = 4;
        ByteBuffer blob = ByteBuffer.allocate(12 + type.length + curve.length + point.length);
        blob.putInt(type.length).put(type).putInt(curve.length).put(curve).putInt(point.length).put(point);
        return HostPin.TYPE + " " + Base64.getEncoder().encodeToString(blob.array());
    }

    @Test public void oneHostOnly() {
        HostPin pin = HostPin.parse(fixture() + " test fixture");
        assertEquals("rigler.org " + fixture() + "\n",
                new String(pin.knownHosts(), StandardCharsets.US_ASCII));
        assertTrue(pin.fingerprint().startsWith("SHA256:"));
        assertEquals(fixture(), pin.publicLine());
    }

    @Test public void rejectMalformedPinsAndInjection() {
        for (String value : new String[]{"", "ssh-ed25519 AAAA", HostPin.TYPE + " AAAA",
                fixture() + "\nother ssh-ed25519 AAAA", HostPin.TYPE + " !!!"}) {
            try {
                HostPin.parse(value);
                fail("Invalid host key accepted");
            } catch (IllegalArgumentException expected) { }
        }
    }

    @Test public void usernameCannotInjectCommands() {
        assertEquals("testuser", SshPilot.validateUser("testuser"));
        for (String value : new String[]{"test;id", "-oProxyCommand", "test@other", ""}) {
            try {
                SshPilot.validateUser(value);
                fail("Invalid username accepted");
            } catch (IllegalArgumentException expected) { }
        }
    }
}
