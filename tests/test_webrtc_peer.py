import asyncio
import importlib.util
import json
import os
import sys
import unittest
from tempfile import TemporaryDirectory
from unittest.mock import patch
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "native-ssh/server"))
SOURCE = Path(__file__).resolve().parents[1] / "native-ssh/server/webrtc-peer.py"
spec = importlib.util.spec_from_file_location("webrtc_peer", SOURCE)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class WireTests(unittest.TestCase):
    def test_scope(self):
        good = {"schema": module.SCHEMA, "type": "transport-test"}
        self.assertEqual(json.loads(module.response(json.dumps(good)))["type"], "transport-ok")
        for bad in ({"schema": module.SCHEMA, "type": "hostname"}, {}, {"command": "id"},
                    {**good, "extra": 1}, "bad", b"test"):
            self.assertIsNone(module.response(bad if isinstance(bad, bytes) else json.dumps(bad)))

    def test_offer_scope(self):
        good = {"schema": module.SCHEMA, "type": "offer",
                "sdp": "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n"}
        self.assertEqual(module.parse_offer(json.dumps(good).encode()), good["sdp"])
        for bad in ({**good, "sdp": good["sdp"] + "m=video 9 RTP/AVP 0\r\n"},
                    {**good, "type": "answer"}, {**good, "extra": 1}):
            with self.assertRaises(ValueError):
                module.parse_offer(json.dumps(bad).encode())
        with self.assertRaises(ValueError):
            module.parse_offer(b"x" * (module.MAX_SIGNAL + 1))


@unittest.skipUnless(importlib.util.find_spec("aiortc"), "Install aiortc to test real transport")
class LiveTransport(unittest.IsolatedAsyncioTestCase):
    async def test_real_stdio_peer(self):
        from aiortc import RTCConfiguration, RTCPeerConnection, RTCSessionDescription

        if os.getuid() == 0:
            self.skipTest("forced command intentionally refuses root")
        proc = await asyncio.create_subprocess_exec(
            sys.executable, "-c",
            "import aioice.ice,runpy,sys; aioice.ice.get_host_addresses=lambda *a,**k:['127.0.0.1']; "
            "sys.argv=[sys.argv[1]]; runpy.run_path(sys.argv[0],run_name='__main__')",
            str(SOURCE), env={**os.environ, "SSH_ORIGINAL_COMMAND": module.COMMAND},
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE)
        peer = RTCPeerConnection(RTCConfiguration(iceServers=[]))
        channel = peer.createDataChannel(module.LABEL)
        received = asyncio.get_running_loop().create_future()

        @channel.on("open")
        def opened():
            channel.send(json.dumps({"schema": module.SCHEMA, "type": "transport-test"}))

        @channel.on("message")
        def message(raw):
            if not received.done():
                received.set_result(json.loads(raw))

        try:
            # Explicit loopback-only ICE; no interface enumeration or external traffic.
            with patch("aioice.ice.get_host_addresses", return_value=["127.0.0.1"]):
                await peer.setLocalDescription(await peer.createOffer())
            proc.stdin.write(json.dumps({"schema": module.SCHEMA, "type": "offer",
                                         "sdp": peer.localDescription.sdp}).encode() + b"\n")
            await proc.stdin.drain()
            raw = await asyncio.wait_for(proc.stdout.readline(), 15)
            self.assertTrue(raw, "no answer")
            answer = json.loads(raw)
            await peer.setRemoteDescription(RTCSessionDescription(answer["sdp"], answer["type"]))
            self.assertEqual(await asyncio.wait_for(received, 15),
                             {"schema": module.SCHEMA, "type": "transport-ok"})
            channel.send(json.dumps({"schema": module.SCHEMA, "type": "hostname"}))
            self.assertEqual(await asyncio.wait_for(proc.wait(), 5), 0)
        finally:
            await peer.close()
            if proc.returncode is None:
                proc.terminate()
                await proc.wait()


@unittest.skipUnless(importlib.util.find_spec("aiortc") and importlib.util.find_spec("msie"),
                     "Install aiortc and use the MSIE module for identity tests")
class MutualTransport(unittest.IsolatedAsyncioTestCase):
    async def run_peer(self, mode):
        import msie
        from aiortc import RTCConfiguration, RTCPeerConnection, RTCSessionDescription
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

        server, client = Ed25519PrivateKey.generate(), Ed25519PrivateKey.generate()
        fp = lambda key: msie.fingerprint(key.public_key().public_bytes_raw().hex())
        other = Ed25519PrivateKey.generate()
        server_pin = fp(client) if mode != "wrong-pin" else "msie:v0:" + "0" * 64
        if mode == "multi-first": server_pin = [fp(client),fp(other)]
        if mode == "multi-second": server_pin = [fp(other),fp(client)]
        if mode == "multi-untrusted": server_pin = [fp(other),"msie:v0:"+"0"*64]
        reader = asyncio.StreamReader()
        got_answer = asyncio.get_running_loop().create_future()
        with patch("aioice.ice.get_host_addresses", return_value=["127.0.0.1"]):
            reports=[]
            notice_calls=[]
            def notice_handler(now):
                notice_calls.append(now)
                return now+8 if len(notice_calls)==1 else None
            def diagnostic_handler(event):
                import webrtc_signaling
                reports.append(webrtc_signaling.validate_diagnostic(event))
                return True
            task = asyncio.create_task(module.serve(reader, got_answer.set_result, (server, server_pin),diagnostics=diagnostic_handler if mode in ("diagnostic","diagnostic-notice") else None,
                 join_notice=notice_handler if mode in ("early-notice","notice","diagnostic-notice") else None))
            peer = RTCPeerConnection(RTCConfiguration(iceServers=[]))
            channel = peer.createDataChannel(module.LABEL)
            result = asyncio.get_running_loop().create_future()
            session = None
            beats = []
            suspended_acks=[]
            diagnostic_acks=[]
            suspended_task=None
            @channel.on("open")
            def opened():
                nonlocal session
                if mode in ("early", "early-heartbeat", "early-live", "early-diagnostic", "early-notice"):
                    channel.send(json.dumps({"schema": module.SCHEMA, "type": "heartbeat-live-notice" if mode=="early-notice" else "heartbeat-live-diagnostic" if mode=="early-diagnostic" else "heartbeat-live" if mode=="early-live" else "heartbeat" if mode == "early-heartbeat" else "hostname"}))
                else:
                    session = msie.Session(client, "offerer", msie.sdp_fingerprint(peer.localDescription.sdp),
                                           msie.sdp_fingerprint(peer.remoteDescription.sdp), fp(server))
                    channel.send(json.dumps(session.identity()))
            @channel.on("message")
            def message(raw):
                nonlocal suspended_task
                if mode in ("early", "early-heartbeat", "early-live", "early-diagnostic", "early-notice"):
                    if json.loads(raw).get("type") in ("hostname-result","heartbeat-result","diagnostic-ready") and not result.done():
                        result.set_result(raw)
                    return
                data = json.loads(raw)
                if data["type"] == "IDENTITY":
                    channel.send(json.dumps(session.receive_identity(data)))
                elif data["type"] == "CHALLENGE":
                    channel.send(json.dumps(session.receive_challenge(data)))
                elif data["type"] == "PROOF":
                    if session.receive_proof(data):
                        request={"schema":module.SCHEMA,"type":"heartbeat-live-diagnostic-notice" if mode=="diagnostic-notice" else "heartbeat-live-notice" if mode=="notice" else "heartbeat-live-diagnostic" if mode=="diagnostic" else "heartbeat-live" if mode in ("heartbeat-live","heartbeat-no-ack","heartbeat-bad-ack","heartbeat-suspended") else "heartbeat" if mode=="heartbeat" else "hostname"}
                        if mode in ("crypto", "crypto-wrong-device"):
                            from test_crypto_identity import fixture
                            device=client.public_key().public_bytes_raw().hex() if mode=="crypto" else other.public_key().public_bytes_raw().hex()
                            request["cryptoIdentity"]=fixture(device,server.public_key().public_bytes_raw().hex())
                        channel.send(json.dumps(request))
                elif data["type"]=="diagnostic-ready" and mode in ("diagnostic","diagnostic-notice"):
                    event={"schema":module.SCHEMA,"type":"direct-diagnostic","sequence":1,"attempt":"a"*32,
                        "pair":"b"*16,"role":"offerer","event":"ice","state":"failed","counts":[0]*8}
                    channel.send(json.dumps(event))
                    channel.send(json.dumps({**event,"sequence":2,"raw":"192.0.2.1"}))
                elif data["type"]=="diagnostic-result" and mode in ("diagnostic","diagnostic-notice"):
                    diagnostic_acks.append(data["stored"])
                elif data["type"] == "heartbeat-result" and not result.done():
                    beats.append(data)
                    if mode in ("diagnostic","diagnostic-notice"):
                        channel.send(json.dumps({"schema":module.SCHEMA,"type":"heartbeat-ack","sequence":data["sequence"]}))
                        if len(beats)==3:result.set_result((beats,reports,diagnostic_acks))
                    elif mode=="notice":
                        channel.send(json.dumps({"schema":module.SCHEMA,"type":"heartbeat-ack","sequence":data["sequence"]}))
                        if len(beats)==3:result.set_result(beats)
                    elif mode=="heartbeat-live":
                        channel.send(json.dumps({"schema":module.SCHEMA,"type":"heartbeat-ack","sequence":data["sequence"]}))
                        if len(beats)==4:result.set_result(beats)
                    elif mode=="heartbeat-suspended":
                        if len(beats)<=4:
                            suspended_acks.append(data["sequence"])
                            if len(beats)==4:
                                async def wake():
                                    await asyncio.sleep(0.3)
                                    self.assertEqual(len(beats),4,"bounded pending window during simulated suspension")
                                    self.assertEqual(channel.readyState,"open")
                                    for n in suspended_acks:
                                        channel.send(json.dumps({"schema":module.SCHEMA,"type":"heartbeat-ack","sequence":n}))
                                suspended_task=asyncio.create_task(wake())
                        else:
                            channel.send(json.dumps({"schema":module.SCHEMA,"type":"heartbeat-ack","sequence":data["sequence"]}))
                            if len(beats)==6:result.set_result(beats)
                    elif mode=="heartbeat-bad-ack":
                        channel.send(json.dumps({"schema":module.SCHEMA,"type":"heartbeat-ack","sequence":data["sequence"]+1}))
                    elif mode=="heartbeat" and len(beats)==3:result.set_result(beats)
                elif data["type"] == "hostname-result" and not result.done():
                    result.set_result(data)
            @channel.on("close")
            def closed():
                if not result.done():
                    result.set_result(beats if mode in ("heartbeat-no-ack","heartbeat-bad-ack") else None)

            try:
                await peer.setLocalDescription(await peer.createOffer())
                reader.feed_data(json.dumps({"schema": module.SCHEMA, "type": "offer",
                                            "sdp": peer.localDescription.sdp}).encode() + b"\n")
                answer = json.loads(await asyncio.wait_for(got_answer, 5))
                if mode == "sha256-only":
                    # Match the browser MSIE answer selector: keep the exact
                    # SHA-256 hash and let DTLS verify it; do not edit other SDP.
                    expected = msie.sdp_fingerprint(answer["sdp"])
                    answer["sdp"] = "\r\n".join(line for line in answer["sdp"].splitlines()
                                                if not line.startswith(("a=fingerprint:sha-384 ", "a=fingerprint:sha-512 "))) + "\r\n"
                    self.assertEqual(msie.sdp_fingerprint(answer["sdp"]), expected)
                await peer.setRemoteDescription(RTCSessionDescription(answer["sdp"], "answer"))
                return await asyncio.wait_for(result, 15)
            finally:
                try:
                    if suspended_task:
                        await suspended_task
                finally:
                    reader.feed_eof()
                    await peer.close()
                    await asyncio.wait_for(task, 5)
                    if mode=="early-notice":self.assertEqual(notice_calls,[])

    async def test_real_mutual_hostname(self):
        import socket
        self.assertEqual(await self.run_peer("valid"),
                         {"schema": module.SCHEMA, "type": "hostname-result", "hostname": socket.gethostname()[:255]})

    async def test_remote_heartbeat_three_distinct_frames_over_one_channel(self):
        import time
        start=time.monotonic()
        beats=await self.run_peer("heartbeat")
        self.assertEqual([b["sequence"] for b in beats],[1,2,3])
        self.assertGreaterEqual(time.monotonic()-start,5.5)
        for b in beats:
            self.assertEqual(set(b),{"schema","type","sequence","value","generatedAt"})
            self.assertEqual(b["schema"],module.SCHEMA)
            self.assertTrue(type(b["value"]) is int and 0<=b["value"]<1_000_000)
            self.assertTrue(type(b["generatedAt"]) is int and abs(b["generatedAt"]-time.time())<20)
    async def test_heartbeat_reject_before_proof(self):
        self.assertIsNone(await self.run_peer("early-heartbeat"))

    async def test_live_exceeds_legacy_limit_with_acks(self):
        with patch.object(module,"HEARTBEAT_LIMIT",2),patch.object(module,"HEARTBEAT_INTERVAL",0.05):
            beats=await self.run_peer("heartbeat-live")
        self.assertEqual([b["sequence"] for b in beats],[1,2,3,4])
    async def test_live_disconnects_when_ack_missing(self):
        with patch.object(module,"HEARTBEAT_ACK_TIMEOUT",0.10),patch.object(module,"HEARTBEAT_RESUME_GRACE",0.25),patch.object(module,"HEARTBEAT_INTERVAL",0.05):
            beats=await self.run_peer("heartbeat-no-ack")
        self.assertTrue(1<=len(beats)<=module.HEARTBEAT_MAX_PENDING)
    async def test_live_resumes_after_missing_ack_with_bounded_pending_frames(self):
        with patch.object(module,"HEARTBEAT_ACK_TIMEOUT",0.20),patch.object(module,"HEARTBEAT_RESUME_GRACE",0.8),patch.object(module,"HEARTBEAT_INTERVAL",0.05):
            beats=await self.run_peer("heartbeat-suspended")
        self.assertEqual([b["sequence"] for b in beats],list(range(1,7)))
    async def test_join_notice_mode_rejects_before_proof(self):
        self.assertIsNone(await self.run_peer("early-notice"))
    async def test_live_join_notice_and_clear_preserve_ack_sequence(self):
        with patch.object(module,"HEARTBEAT_INTERVAL",0.05):
            beats=await self.run_peer("notice")
        self.assertEqual([b["sequence"] for b in beats],[1,2,3])
        self.assertEqual(beats[0]["pendingJoinUntil"],beats[0]["generatedAt"]+8)
        self.assertIsNone(beats[1]["pendingJoinUntil"])
        self.assertIsNone(beats[2]["pendingJoinUntil"])
        self.assertEqual(set(beats[0]),{"schema","type","sequence","value","generatedAt","pendingJoinUntil"})
    async def test_join_notice_coexists_with_authenticated_diagnostics(self):
        with patch.object(module,"HEARTBEAT_INTERVAL",0.08):
            beats,reports,acks=await self.run_peer("diagnostic-notice")
        self.assertEqual([b["sequence"] for b in beats],[1,2,3])
        self.assertEqual(beats[0]["pendingJoinUntil"],beats[0]["generatedAt"]+8)
        self.assertIsNone(beats[1]["pendingJoinUntil"])
        self.assertEqual(len(reports),1)
        self.assertEqual(acks,[True,False])
    async def test_diagnostic_mode_rejects_before_proof(self):
        self.assertIsNone(await self.run_peer("early-diagnostic"))

    async def test_diagnostics_on_authenticated_live_channel_preserve_heartbeats(self):
        with patch.object(module,"HEARTBEAT_INTERVAL",0.08):
            beats,reports,acks=await self.run_peer("diagnostic")
        self.assertEqual([v["sequence"] for v in beats],[1,2,3])
        self.assertEqual(len(reports),1)
        self.assertEqual(acks,[True,False])
    async def test_live_rejects_invalid_ack(self):
        with patch.object(module,"HEARTBEAT_INTERVAL",0.05):
            beats=await self.run_peer("heartbeat-bad-ack")
        self.assertEqual(len(beats),1)
    async def test_live_rejects_before_proof(self):
        self.assertIsNone(await self.run_peer("early-live"))

    async def test_real_crypto_identity_over_mutual_transport(self):
        result=await self.run_peer("crypto")
        self.assertEqual(result["cryptoAddress"],"LVuDpNCSSj6pQ7t9Pv6d6sUkLKoqDEVUnJ")
        self.assertIsNone(await self.run_peer("crypto-wrong-device"))

    async def test_real_mutual_hostname_sha256_only_answer(self):
        import socket
        self.assertEqual(await self.run_peer("sha256-only"),
                         {"schema": module.SCHEMA, "type": "hostname-result", "hostname": socket.gethostname()[:255]})

    async def test_real_reject_unpinned(self):
        self.assertIsNone(await self.run_peer("wrong-pin"))

    async def test_real_reject_before_proof(self):
        self.assertIsNone(await self.run_peer("early"))

    async def test_real_accept_either_enrolled_device(self):
        import socket
        expected={"schema":module.SCHEMA,"type":"hostname-result","hostname":socket.gethostname()[:255]}
        self.assertEqual(await self.run_peer("multi-first"),expected)
        self.assertEqual(await self.run_peer("multi-second"),expected)

    async def test_real_reject_third_device(self):
        self.assertIsNone(await self.run_peer("multi-untrusted"))


class TrustTests(unittest.TestCase):
    def test_two_pins_and_legacy_conflict(self):
        a,b=("msie:v0:"+s*64 for s in ("a","b"))
        with TemporaryDirectory() as t:
            root=Path(t)
            multi=root/"trusted-peers.json"
            multi.write_text(json.dumps({"chromebook":a,"phone":b}))
            multi.chmod(0o600)
            self.assertEqual(module.read_trusted_peers(root),frozenset([a,b]))
            legacy=root/"trusted-peer"
            legacy.write_text(a+"\n")
            legacy.chmod(0o600)
            with self.assertRaises(ValueError):module.read_trusted_peers(root)
            multi.unlink()
            self.assertEqual(module.read_trusted_peers(root),frozenset([a]))
    def test_reject_duplicate_and_invalid_pins(self):
        a="msie:v0:"+"a"*64
        for raw in (b"{}",json.dumps({"a":a,"b":a}).encode(),b'{"bad label":"x"}',
                    ('{"a":"'+a+'","a":"'+a+'"}').encode()):
            with self.assertRaises(ValueError):module.parse_trusted_peers(raw)


if __name__ == "__main__":
    unittest.main()
