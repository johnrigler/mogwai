import asyncio
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT/"tools"),str(ROOT/"native-ssh/server")]
import webrtc_signaling as sig
import msie

FINGERPRINT=":".join(["AA"]*32)
OFFER=json.dumps({"schema":"mogwai-ssh-peer-v1","type":"offer","sdp":f"v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=fingerprint:sha-256 {FINGERPRINT}\r\n"})

def generate():return msie.Ed25519PrivateKey.generate()
def pin(key):return msie.fingerprint(sig.public_key(key))
def request(client,server,issued=100,offer=OFFER,context=sig.OFFER_CONTEXT):
    return msie.attest(client,sig.public_key(server),context,json.dumps({"issuedAt":issued,"offer":offer}))
def raw(obj):return json.dumps(obj).encode()

class SignalTests(unittest.TestCase):
    def setUp(self):
        self.client,self.server=generate(),generate()
        self.pins={pin(self.client)}
        self.msg=request(self.client,self.server)
    def test_valid(self):
        actual=sig.authenticate_offer(raw(self.msg),self.server,self.pins,100)
        self.assertEqual(actual,(self.msg["id"],sig.public_key(self.client),pin(self.client),OFFER.encode()))
    def test_untrusted_expired_wrong_recipient_and_context(self):
        for m in (request(generate(),self.server), request(self.client,self.server,69),
                  request(self.client,self.server,106), request(self.client,generate()),
                  request(self.client,self.server,context="unrelated")):
            with self.assertRaises(ValueError):sig.authenticate_offer(raw(m),self.server,self.pins,100)
    def test_tampered_and_media_offer(self):
        bad=OFFER.replace("m=application","m=video")
        for m in ({**self.msg,"payload":"{}"}, request(self.client,self.server,offer=bad),
                  {**self.msg,"signature":"00"*64}):
            with self.assertRaises(ValueError):sig.authenticate_offer(raw(m),self.server,self.pins,100)
    def test_duplicate_and_oversized(self):
        for data in (b'{"a":1,"a":2}', b"x"*32769, b"\xff"):
            with self.assertRaises(ValueError):sig.authenticate_offer(data,self.server,self.pins,100)
    def test_answer_bound_to_request(self):
        answer=OFFER.replace('"offer"','"answer"')
        a=sig.signed_answer(self.server,sig.public_key(self.client),self.msg["id"],answer.encode())
        self.assertTrue(msie.verify_attestation(a,sig.public_key(self.client),sig.ANSWER_CONTEXT))
        self.assertEqual(json.loads(a["payload"]),{"requestId":self.msg["id"],"answer":answer})
        self.assertFalse(msie.verify_attestation(a,sig.public_key(generate()),sig.ANSWER_CONTEXT))
    def test_durable_replay_and_concurrency(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d); ident="a"*64
            first,second,third=[pin(generate()) for _ in range(3)]
            with sig.signal_lease(p,ident,100,pin=first):
                with self.assertRaises(BlockingIOError):
                    with sig.signal_lease(p,"b"*64,100,pin=first):pass
                with sig.signal_lease(p,"b"*64,100,pin=second):
                    with self.assertRaises(BlockingIOError):
                        with sig.signal_lease(p,"c"*64,100,pin=third):pass
                with sig.signal_lease(p,"c"*64,100,pin=third):pass
            with self.assertRaises(ValueError):
                with sig.signal_lease(p,ident,100,pin=second):pass
            for i in range(5):
                with sig.signal_lease(p, f"{i:064x}",100,pin=first):pass
            with self.assertRaises(ValueError):
                with sig.signal_lease(p,"f"*64,100,pin=first):pass
            with sig.signal_lease(p,"f"*64,161,pin=first):pass
            self.assertEqual((p/"signaling-replay.json").stat().st_mode&0o777,0o600)

    def test_join_notice_reader_checks_recipient_membership_expiry_and_exact_fields(self):
        root=Path("/tmp/synthetic-notice-state")
        pins=frozenset([pin(generate()),pin(generate())])
        good={"schema":sig.NOTICE_SCHEMA,"slot":2,"expiresAt":108}
        with patch.object(sig,"private_root"),patch.object(sig,"read_trusted_peers",return_value=pins),patch.object(sig,"private_file") as read:
            read.return_value=json.dumps(good).encode()
            self.assertEqual(sig.pending_join_until(root,2,pins,100),108)
            self.assertIsNone(sig.pending_join_until(root,1,pins,100))
            self.assertIsNone(sig.pending_join_until(root,2,pins,108))
            for bad in ({**good,"expiresAt":109},{**good,"slot":True},{**good,"raw":"not allowed"},{**good,"schema":"wrong"}):
                read.return_value=json.dumps(bad).encode()
                self.assertIsNone(sig.pending_join_until(root,2,pins,100))
            read.return_value=json.dumps(good).encode()
            with patch.object(sig,"read_trusted_peers",return_value=frozenset([pin(generate()),pin(generate())])):
                self.assertIsNone(sig.pending_join_until(root,2,pins,100))
    def test_private_join_notice_rejects_symlink_permissions_and_missing_file(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d).resolve()
            a,b=pin(generate()),pin(generate())
            pins=frozenset([a,b])
            trust=root/"trusted-peers.json";trust.write_text(json.dumps({"a":a,"b":b}));trust.chmod(0o600)
            path=root/"rendezvous-notice-v1.json"
            self.assertIsNone(sig.pending_join_until(root,1,pins,100))
            path.write_text(json.dumps({"schema":sig.NOTICE_SCHEMA,"slot":1,"expiresAt":108}));path.chmod(0o600)
            self.assertEqual(sig.pending_join_until(root,1,pins,100),108)
            path.chmod(0o644)
            self.assertIsNone(sig.pending_join_until(root,1,pins,100))
            path.unlink();path.symlink_to("/dev/null")
            self.assertIsNone(sig.pending_join_until(root,1,pins,100))
    def test_diagnostic_records_are_private_bounded_and_reject_raw_fields(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            v={"schema":"mogwai-ssh-peer-v1","type":"direct-diagnostic","sequence":1,
               "attempt":"a"*32,"pair":"b"*16,"role":"offerer","event":"ice","state":"failed","counts":[0]*8}
            self.assertTrue(sig.diagnostic_record(root,1,v,100))
            self.assertFalse(sig.diagnostic_record(root,1,v,100))
            for bad in ({**v,"address":"192.0.2.1"},{**v,"state":"raw error 192.0.2.1"},
                        {**v,"counts":[-1]*8},{**v,"attempt":"bad"}):
                with self.assertRaises(ValueError):sig.diagnostic_record(root,1,bad,100)
            for i in range(2,70):
                self.assertTrue(sig.diagnostic_record(root,1,{**v,"sequence":i},100))
            target=root/"direct-diagnostics-v1";path=target/"device-1.json"
            self.assertEqual(target.stat().st_mode&0o777,0o700)
            self.assertEqual(path.stat().st_mode&0o777,0o600)
            data=json.loads(path.read_text());self.assertEqual(len(data["events"]),64)
            self.assertNotIn("address",path.read_text())
            self.assertTrue(sig.diagnostic_record(root,2,{**v,"role":"answerer"},100))
            self.assertTrue(sig.diagnostic_record(root,1,{**v,"attempt":"c"*32},101))
            self.assertEqual(len(json.loads(path.read_text())["events"]),1)
            path.unlink();path.symlink_to("/dev/null")
            with self.assertRaises(OSError):sig.diagnostic_record(root,1,v,101)

    def test_symlink_and_no_creation(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)
            with self.assertRaises(FileNotFoundError):sig.existing_identity(p)
            self.assertFalse((p/"identity.key").exists())
            (p/"signaling.lock").symlink_to("/dev/null")
            with self.assertRaises(OSError):
                with sig.signal_lease(p,"a"*64,100,pin=pin(self.client)):pass
    def test_authorization_precedes_lease_and_ice(self):
        async def check():
            with tempfile.TemporaryDirectory() as d:
                path=Path(d)
                with patch.object(sig._peer,"serve") as serve:
                    with self.assertRaises(ValueError):
                        await sig.serve_signed(raw(request(generate(),self.server,int(time.time()))), lambda _:None,
                                               self.server,self.pins,path)
                    serve.assert_not_called()
                    self.assertEqual(list(path.iterdir()),[])
        asyncio.run(check())

    def test_cue_bridge_session_membership_and_expiry(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);a="a"*64;b="b"*64;c="c"*64
            update=lambda slot,req,action="poll",now=100:sig.cue_bridge(root,slot,req,action,now)
            self.assertEqual(update(1,a),{"paired":False,"cue":"standby"})
            self.assertFalse(update(1,a,"go")["paired"])
            self.assertTrue(update(2,b)["paired"])
            self.assertEqual(update(1,a,"go")["cue"],"go")
            self.assertEqual(update(2,b)["cue"],"go")
            self.assertEqual(update(2,b,"standby")["cue"],"standby")
            self.assertEqual(update(1,a)["cue"],"standby")
            self.assertFalse(update(1,c,"go")["paired"])
            self.assertEqual(update(1,a,"go")["cue"],"go")
            self.assertFalse(update(2,b,"leave")["paired"])
            self.assertEqual(update(1,a),{"paired":False,"cue":"standby"})
            self.assertEqual(update(2,c),{"paired":True,"cue":"standby"})
            self.assertEqual(update(1,a,now=106),{"paired":False,"cue":"standby"})
            with self.assertRaises(ValueError):update(1,a,"record")
            with self.assertRaises(ValueError):update(3,a)

    def test_controller_one_move_one_ack_and_no_replay(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            requests={1:"a"*64,2:"b"*64}
            def step(slot, message=None, now=100):
                return sig.cue_bridge(root,slot,requests[slot],"layout-lantern" if message else "video-open-poll",
                                      now,lantern=message or {"op":"poll"})
            step(1)
            epoch=step(2)["pairEpoch"]
            step(1)
            token={"pairEpoch":epoch,"key":"4"*32}
            step(1,dict(token,op="start",game="zork1"))
            press=dict(token,op="press",sequence=1,action="move",command="open door")
            self.assertEqual(step(1,press)["lantern"]["sequence"],0)
            self.assertIsNone(step(2,press)["lantern"]["input"])
            self.assertEqual(step(1)["lantern"]["input"],{"action":"move","command":"open door"})
            self.assertEqual(step(2,dict(press,sequence=2))["lantern"]["sequence"],1)
            ack=dict(token,op="ack",sequence=1,ok=True)
            self.assertEqual(step(2,ack)["lantern"]["status"],"pending")
            self.assertEqual(step(1,ack)["lantern"]["status"],"ok")
            self.assertIsNone(step(1)["lantern"]["input"])
            self.assertEqual(step(2,press)["lantern"]["status"],"ok")
            self.assertNotIn("open door",(root/"cue-lantern-v1.json").read_text())
            self.assertEqual(step(2,dict(press,sequence=2,command="n\ns"))["lantern"]["sequence"],1)
            step(2,dict(press,sequence=2))
            for t in (103,106,109,110):
                step(2,now=t)
                state=step(1,now=t)
            self.assertEqual(state["lantern"]["status"],"expired")
            self.assertIsNone(state["lantern"]["input"])
            requests[2]="c"*64
            step(2,now=111)
            self.assertEqual(step(1,now=111)["lantern"]["role"],"none")
            self.assertEqual(step(1,dict(token,op="start",game="zork1"),now=111)["lantern"]["role"],"none")

    def test_public_video_link_only_on_two_opted_in_channels(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            a,b="a"*64,"b"*64
            poll={"op":"poll"}
            sig.cue_bridge(root,1,a,"video-open-poll",100)
            state=sig.cue_bridge(root,2,b,"video-open-poll",100,lantern=poll)
            url="https://video.example.org/watch/abc"
            def request_link(link):
                return sig.cue_bridge(root,2,b,"video-open-request",100,media_epoch=state["pairEpoch"][:32],
                                      video_id=link,lantern=poll)
            with self.assertRaises(ValueError):request_link(url)
            sig.cue_bridge(root,1,a,"video-open-poll",100,lantern=poll)
            for unsafe in ("javascript:alert(1)","http://example.org/","https://user@example.org/",
                           "https://127.0.0.1/","https://example.org/"+"x"*2048):
                with self.assertRaises(ValueError):request_link(unsafe)
            self.assertIsNone(request_link(url)["videoId"])
            host=sig.cue_bridge(root,1,a,"video-open-poll",100,lantern=poll)
            self.assertEqual(host["videoId"],url)
            sig.cue_bridge(root,1,a,"video-open-loaded",100,media_epoch=host["mediaEpoch"],video_sequence=1)
            self.assertNotIn(url,(root/"cue-video-open-v1.json").read_text())

    def test_layout_is_distinct_epoch_bound_and_v1_compatible(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            a,b,c="a"*64,"b"*64,"c"*64
            update=lambda slot,req,action="layout-poll",now=100:sig.cue_bridge(root,slot,req,action,now)
            self.assertFalse(update(1,a)["paired"])
            x=update(2,b);self.assertTrue(x["paired"]);self.assertEqual(x["layoutSequence"],0)
            self.assertEqual(update(1,a,"go"),{"paired":True,"cue":"go"})
            y=update(1,a,"layout-full")
            self.assertEqual((y["cue"],y["layout"],y["layoutSequence"]),("go","full",1))
            self.assertEqual(update(2,b),y)
            self.assertEqual(update(1,a,"poll"),{"paired":True,"cue":"go"})
            self.assertFalse(update(1,c,"layout-normal")["paired"])
            self.assertEqual(update(2,b),y)
            self.assertEqual(update(2,b,"layout-full")["layoutSequence"],2)
            self.assertEqual(update(1,a,"layout-normal")["layoutSequence"],3)
            self.assertFalse(update(2,b,"layout-leave")["paired"])
            z=update(2,c);self.assertTrue(z["paired"])
            self.assertNotEqual(z["pairEpoch"],y["pairEpoch"])
            self.assertEqual((z["cue"],z["layout"],z["layoutSequence"]),("standby","normal",0))

    def test_authoritative_playback_claim_confirmation_and_reset(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);a,b,c="a"*64,"b"*64,"c"*64
            def update(slot,req,action="media-poll",epoch=None,now=100):
                return sig.cue_bridge(root,slot,req,action,now,media_epoch=epoch)
            update(1,a);self.assertEqual(update(2,b)["playbackState"],"unavailable")
            x=update(1,a,"media-report-playing");e=x["mediaEpoch"]
            self.assertEqual(x["mediaRole"],"host");self.assertFalse(x["mediaReady"])
            self.assertEqual(update(2,b,"media-pause",e)["playbackSequence"],0)
            self.assertEqual(update(2,b,"media-report-paused")["mediaRole"],"controller")
            x=update(1,a,"media-report-playing",e);self.assertTrue(x["mediaReady"])
            self.assertEqual(update(2,b)["playbackState"],"playing")
            y=update(2,b,"media-pause",e)
            self.assertEqual((y["playbackCommand"],y["playbackSequence"],y["playbackState"]),("pause",1,"playing"))
            self.assertEqual(update(1,a,"media-play",e)["playbackSequence"],1)
            self.assertEqual(update(2,b,"media-report-paused",e)["playbackState"],"playing")
            self.assertEqual(update(1,a,"media-report-paused",e)["playbackState"],"paused")
            self.assertEqual(update(2,b)["playbackState"],"paused")
            self.assertEqual(update(1,a,"media-report-playing",e)["playbackState"],"playing")
            self.assertEqual(update(2,b,"media-release",e)["mediaRole"],"controller")
            update(2,b,"media-leave");z=update(2,c)
            self.assertEqual((z["mediaRole"],z["playbackState"],z["playbackSequence"]),("none","unavailable",0))
            self.assertEqual(update(2,c,"media-pause",e)["playbackSequence"],0)
            fresh=update(1,a,"media-report-playing");self.assertNotEqual(fresh["mediaEpoch"],e)
            self.assertFalse(fresh["mediaReady"])

    def test_video_requests_are_ephemeral_role_scoped_and_both_peers_capable(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);a,b,c="a"*64,"b"*64,"c"*64
            def update(slot,req,action="video-poll",epoch=None,now=100,**kwargs):
                return sig.cue_bridge(root,slot,req,action,now,media_epoch=epoch,**kwargs)
            update(1,a);update(2,b,"media-poll")
            e=update(1,a,"media-report-playing")["mediaEpoch"]
            update(1,a,"media-report-playing",e)
            self.assertFalse(update(1,a)["videoReady"])
            self.assertTrue(update(2,b)["videoReady"])
            self.assertEqual(update(1,a,"video-request",e,video_id="abcdefghijk")["videoSequence"],0)
            with self.assertRaises(ValueError):
                update(2,b,"video-request",e,video_id="https://example.test")
            self.assertEqual(update(2,b,"video-request","f"*32,video_id="abcdefghijk")["videoSequence"],0)
            result=update(2,b,"video-request",e,video_id="abcdefghijk")
            self.assertEqual((result["videoStatus"],result["videoSequence"],result["videoId"]),("pending",1,None))
            self.assertEqual(update(1,a)["videoId"],"abcdefghijk")
            self.assertEqual(update(2,b,"video-loaded",e,video_sequence=1)["videoStatus"],"pending")
            self.assertEqual(update(1,a,"video-loaded",e,video_sequence=2)["videoStatus"],"pending")
            self.assertEqual(update(2,b,"video-request",e,video_id="ABCDEFGHIJK")["videoSequence"],1)
            self.assertEqual(update(1,a,"video-loaded",e,video_sequence=1)["videoStatus"],"loaded")
            self.assertEqual(update(2,b)["videoStatus"],"loaded")
            self.assertNotIn("abcdefghijk",(root/"cue-video-v1.json").read_text())
            self.assertEqual(update(2,b,"video-request",e,video_id="ABCDEFGHIJK")["videoSequence"],2)
            self.assertEqual(update(1,a,"video-error",e,video_sequence=2)["videoStatus"],"error")
            update(2,b,"video-request",e,video_id="abcdefghijk")
            for tick in range(101,127):
                update(1,a,now=tick);expired=update(2,b,now=tick)
            self.assertEqual(expired["videoStatus"],"error")
            self.assertIsNone(json.loads((root/"cue-video-v1.json").read_text())["id"])
            update(2,b,"video-leave",now=127)
            fresh=update(2,c,now=127)
            self.assertEqual((fresh["videoReady"],fresh["videoSequence"],fresh["videoId"]),(False,0,None))

    def test_paired_empty_player_accepts_first_video_without_manual_host(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);a,b,c="a"*64,"b"*64,"c"*64
            def update(slot,req,action="video-open-poll",epoch=None,now=100,**kwargs):
                return sig.cue_bridge(root,slot,req,action,now,media_epoch=epoch,**kwargs)
            self.assertFalse(update(1,a)["videoReady"])
            self.assertFalse(update(2,b)["videoReady"])
            before=update(1,a)
            self.assertTrue(before["videoReady"])
            self.assertEqual(before["mediaRole"],"none")
            self.assertFalse(before["mediaReady"])
            self.assertEqual(update(2,b,"video-open-request","0"*32,video_id="abcdefghijk")["mediaRole"],"none")
            result=update(2,b,"video-open-request",before["pairEpoch"][:32],video_id="abcdefghijk")
            self.assertEqual((result["mediaRole"],result["mediaReady"],result["videoStatus"],result["videoId"]),("controller",False,"pending",None))
            epoch=result["mediaEpoch"]
            host=update(1,a)
            self.assertEqual((host["mediaRole"],host["videoId"],host["videoSequence"]),("host","abcdefghijk",1))
            self.assertEqual(update(2,b,"media-play",epoch)["playbackSequence"],0)
            update(1,a,"media-report-ready",epoch)
            result=update(1,a,"video-open-loaded",epoch,video_sequence=1)
            self.assertTrue(result["mediaReady"])
            self.assertEqual(result["videoStatus"],"loaded")
            self.assertNotIn("abcdefghijk",(root/"cue-video-open-v1.json").read_text())
            self.assertEqual(update(2,b,"media-play",epoch)["playbackSequence"],1)
            update(2,b,"video-open-leave")
            fresh=update(2,c)
            self.assertEqual((fresh["videoReady"],fresh["mediaRole"],fresh["videoSequence"]),(False,"none",0))

@unittest.skipUnless(importlib.util.find_spec("aiortc"),"Install aiortc for real WebRTC tests")
class RealSignaling(unittest.IsolatedAsyncioTestCase):
    async def test_real_signed_hostname(self):
        from aiortc import RTCConfiguration, RTCPeerConnection, RTCSessionDescription
        import socket
        client,server=generate(),generate()
        peer=RTCPeerConnection(RTCConfiguration(iceServers=[]))
        channel=peer.createDataChannel("mogwai-ssh-peer-v1")
        answer=asyncio.get_running_loop().create_future()
        result=asyncio.get_running_loop().create_future()
        session=None
        @channel.on("open")
        def opened():
            nonlocal session
            session=msie.Session(client,"offerer",msie.sdp_fingerprint(peer.localDescription.sdp),
                                 msie.sdp_fingerprint(peer.remoteDescription.sdp),pin(server))
            channel.send(json.dumps(session.identity()))
        @channel.on("message")
        def received(raw_message):
            m=json.loads(raw_message)
            if m["type"]=="IDENTITY":channel.send(json.dumps(session.receive_identity(m)))
            elif m["type"]=="CHALLENGE":channel.send(json.dumps(session.receive_challenge(m)))
            elif m["type"]=="PROOF":
                if session.receive_proof(m):channel.send(json.dumps({"schema":"mogwai-ssh-peer-v1","type":"hostname"}))
            elif m["type"]=="hostname-result":result.set_result(m["hostname"])
        with tempfile.TemporaryDirectory() as d, patch("aioice.ice.get_host_addresses",return_value=["127.0.0.1"]):
            task=None
            try:
                await peer.setLocalDescription(await peer.createOffer())
                offer=json.dumps({"schema":"mogwai-ssh-peer-v1","type":"offer","sdp":peer.localDescription.sdp})
                req=request(client,server,int(time.time()),offer=offer)
                task=asyncio.create_task(sig.serve_signed(raw(req),answer.set_result,server,{pin(client)},Path(d)))
                a=await asyncio.wait_for(answer,5)
                self.assertTrue(msie.verify_attestation(a,sig.public_key(client),sig.ANSWER_CONTEXT))
                body=json.loads(a["payload"])
                self.assertEqual(body["requestId"],req["id"])
                desc=json.loads(body["answer"])
                await peer.setRemoteDescription(RTCSessionDescription(desc["sdp"],desc["type"]))
                self.assertEqual(await asyncio.wait_for(result,10),socket.gethostname())
            finally:
                await peer.close()
                if task:await asyncio.wait_for(task,5)

    async def test_real_two_signed_cue_peers(self):
        await self._real_two_signed_cue_peers(False)

    async def test_real_two_signed_layout_peers(self):
        await self._real_two_signed_cue_peers(True)

    async def test_real_two_signed_playback_peers(self):
        await self._real_two_signed_cue_peers(True,True)

    async def test_real_two_signed_video_peers(self):
        await self._real_two_signed_cue_peers(True,True,True)

    async def test_real_paired_open_video_without_host(self):
        await self._real_two_signed_cue_peers(True,True,True,True)

    async def test_real_paired_game_and_link(self):
        await self._real_two_signed_cue_peers(True,True,True,True,True)

    async def _real_two_signed_cue_peers(self,layout,media=False,video=False,open_video=False,controls=False):
        from aiortc import RTCConfiguration, RTCPeerConnection, RTCSessionDescription
        server=generate()
        clients=[generate(),generate()]
        pins={pin(k) for k in clients}
        peers=[];tasks=[]
        schema="mogwai-ssh-peer-v1"
        with tempfile.TemporaryDirectory() as d, patch("aioice.ice.get_host_addresses",return_value=["127.0.0.1"]):
            async def connect(key):
                pc=RTCPeerConnection(RTCConfiguration(iceServers=[]));peers.append(pc)
                ch=pc.createDataChannel(schema,protocol="mogwai-controls-v1" if controls else "");queue=asyncio.Queue();session=None
                @ch.on("open")
                def opened():
                    nonlocal session
                    session=msie.Session(key,"offerer",msie.sdp_fingerprint(pc.localDescription.sdp),msie.sdp_fingerprint(pc.remoteDescription.sdp),pin(server))
                    ch.send(json.dumps(session.identity()))
                @ch.on("message")
                def got(data):
                    m=json.loads(data);kind=m["type"]
                    if kind=="IDENTITY":ch.send(json.dumps(session.receive_identity(m)))
                    elif kind=="CHALLENGE":ch.send(json.dumps(session.receive_challenge(m)))
                    elif kind=="PROOF":
                        if session.receive_proof(m):ch.send(json.dumps({"schema":schema,"type":"heartbeat-live-video-open" if open_video else "heartbeat-live-video" if video else "heartbeat-live-media" if media else "heartbeat-live-cue-layout" if layout else "heartbeat-live-cue"}))
                    elif kind=="heartbeat-result":
                        ch.send(json.dumps({"schema":schema,"type":"heartbeat-ack","sequence":m["sequence"]}))
                    elif kind=="cue-state":queue.put_nowait(m)
                await pc.setLocalDescription(await pc.createOffer())
                offer=json.dumps({"schema":schema,"type":"offer","sdp":pc.localDescription.sdp})
                req=request(key,server,int(time.time()),offer=offer)
                answer=asyncio.get_running_loop().create_future()
                tasks.append(asyncio.create_task(sig.serve_signed(raw(req),answer.set_result,server,pins,Path(d))))
                envelope=await asyncio.wait_for(answer,5)
                self.assertTrue(msie.verify_attestation(envelope,sig.public_key(key),sig.ANSWER_CONTEXT))
                body=json.loads(json.loads(envelope["payload"])["answer"])
                await pc.setRemoteDescription(RTCSessionDescription(body["sdp"],body["type"]))
                return pc,ch,queue
            async def expect(q,paired,cue):
                async def read():
                    while True:
                        m=await q.get()
                        if (m["paired"],m["cue"])==(paired,cue):return
                await asyncio.wait_for(read(),6)
            try:
                x,y=await connect(clients[0]),await connect(clients[1])
                await asyncio.gather(expect(x[2],True,"standby"),expect(y[2],True,"standby"))
                x[1].send(json.dumps({"schema":schema,"type":"cue-set","cue":"go"}))
                await asyncio.gather(expect(x[2],True,"go"),expect(y[2],True,"go"))
                y[1].send(json.dumps({"schema":schema,"type":"cue-set","cue":"standby"}))
                await asyncio.gather(expect(x[2],True,"standby"),expect(y[2],True,"standby"))
                if layout:
                    async def check_layout(q,name,seq):
                        async def read():
                            while True:
                                m=await q.get()
                                if m.get("layout")==name and m.get("layoutSequence")==seq:
                                    self.assertEqual(m["cue"],"standby");return
                        await asyncio.wait_for(read(),6)
                    await asyncio.sleep(.3)
                    x[1].send(json.dumps({"schema":schema,"type":"cue-layout","layout":"full"}))
                    await asyncio.gather(check_layout(x[2],"full",1),check_layout(y[2],"full",1))
                    await asyncio.sleep(.3)
                    y[1].send(json.dumps({"schema":schema,"type":"cue-layout","layout":"normal"}))
                    await asyncio.gather(check_layout(x[2],"normal",2),check_layout(y[2],"normal",2))
                if media:
                    async def state(q,predicate):
                        async def read():
                            while True:
                                m=await q.get()
                                if predicate(m):return m
                        return await asyncio.wait_for(read(),6)
                    def report(ch,actual,epoch):
                        ch.send(json.dumps({"schema":schema,"type":"media-report","state":actual,"epoch":epoch}))
                    if open_video:
                        blank=await state(y[2],lambda m:m["videoReady"] and m["mediaRole"]=="none")
                        source="abcdefghijk"
                        if controls:
                            key="e"*32
                            def send(ch,**message):
                                ch.send(json.dumps(dict(schema=schema,type="lantern",pairEpoch=blank["pairEpoch"],message=dict(key=key,**message))))
                            def role(name):
                                return lambda m:m.get("lantern",{}).get("role")==name
                            await state(x[2],role("none"))
                            send(x[1],op="start",game="zork1")
                            await state(y[2],role("controller"))
                            send(y[1],op="press",sequence=1,action="move",command="nw")
                            press=await state(x[2],lambda m:m.get("lantern",{}).get("status")=="pending")
                            self.assertEqual(press["lantern"]["input"],dict(action="move",command="nw"))
                            send(x[1],op="ack",sequence=1,ok=True)
                            done=await state(y[2],lambda m:m.get("lantern",{}).get("status")=="ok")
                            self.assertIsNone(done["lantern"]["input"])
                            send(x[1],op="stop")
                            await state(y[2],role("none"))
                            source="https://video.example.org/demo.webm"
                        y[1].send(json.dumps({"schema":schema,"type":"video-request","epoch":blank["pairEpoch"][:32],"id":source}))
                        host=await state(x[2],lambda m:m["videoStatus"]=="pending" and m["mediaRole"]=="host")
                        self.assertEqual(host["videoId"],source)
                        self.assertFalse(host["mediaReady"])
                        controller=await state(y[2],lambda m:m["videoStatus"]=="pending")
                        self.assertIsNone(controller["videoId"])
                        report(x[1],"ready",host["mediaEpoch"])
                        await state(y[2],lambda m:m["mediaReady"])
                        x[1].send(json.dumps({"schema":schema,"type":"video-result","epoch":host["mediaEpoch"],"sequence":1,"status":"loaded"}))
                        await state(y[2],lambda m:m["videoStatus"]=="loaded")
                        self.assertIsNone(json.loads((Path(d)/"cue-video-open-v1.json").read_text())["id"])
                        await x[0].close()
                        await expect(y[2],False,"standby")
                        return
                    report(x[1],"playing",None)
                    initial=await state(x[2],lambda m:m["mediaRole"]=="host" and not m["mediaReady"])
                    epoch=initial["mediaEpoch"]
                    report(x[1],"playing",epoch)
                    await state(y[2],lambda m:m["mediaReady"] and m["playbackState"]=="playing")
                    y[1].send(json.dumps({"schema":schema,"type":"media-command","command":"pause","epoch":epoch}))
                    pending=await state(x[2],lambda m:m["playbackSequence"]==1 and m["playbackCommand"]=="pause")
                    self.assertEqual(pending["playbackState"],"playing") # not optimistic
                    report(x[1],"paused",epoch)
                    await state(y[2],lambda m:m["playbackState"]=="paused")
                    await asyncio.sleep(.15)
                    report(x[1],"playing",epoch) # local native play
                    await state(y[2],lambda m:m["playbackState"]=="playing")
                    if video:
                        await state(y[2],lambda m:m["videoReady"])
                        y[1].send(json.dumps({"schema":schema,"type":"video-request","epoch":epoch,"id":"abcdefghijk"}))
                        pending=await state(x[2],lambda m:m["videoStatus"]=="pending")
                        self.assertEqual((pending["videoSequence"],pending["videoId"]),(1,"abcdefghijk"))
                        remote=await state(y[2],lambda m:m["videoStatus"]=="pending")
                        self.assertIsNone(remote["videoId"])
                        report(x[1],"ready",epoch)
                        x[1].send(json.dumps({"schema":schema,"type":"video-result","epoch":epoch,"sequence":1,"status":"loaded"}))
                        await state(y[2],lambda m:m["videoStatus"]=="loaded" and m["playbackState"]=="ready")
                        self.assertIsNone(json.loads((Path(d)/"cue-video-v1.json").read_text())["id"])
                await x[0].close()
                await expect(y[2],False,"standby")
                if video:
                    # Sleep destroys one transport; reconnect the exact same
                    # enrolled key, without touching the other live peer.
                    await asyncio.wait_for(tasks[0],5)
                    x=await connect(clients[0])
                    await asyncio.gather(expect(x[2],True,"standby"),expect(y[2],True,"standby"))
                    fresh=await state(y[2],lambda m:m["paired"] and m["mediaRole"]=="none")
                    self.assertFalse(fresh["mediaReady"])
                    self.assertFalse(fresh["videoReady"])
                    self.assertEqual(fresh["videoSequence"],0)
                    report(x[1],"paused",None)
                    claim=await state(x[2],lambda m:m["mediaRole"]=="host" and not m["mediaReady"])
                    self.assertNotEqual(claim["mediaEpoch"],epoch)
                    await asyncio.sleep(.15)
                    report(x[1],"paused",claim["mediaEpoch"])
                    await state(y[2],lambda m:m["mediaReady"] and m["playbackState"]=="paused")
                    # Both devices have now gone to sleep; rejoin in reverse
                    # order. Neither old host nor video request can survive.
                    await x[0].close();await y[0].close()
                    await asyncio.gather(*(asyncio.wait_for(t,5) for t in tasks))
                    y=await connect(clients[1]);x=await connect(clients[0])
                    await asyncio.gather(expect(x[2],True,"standby"),expect(y[2],True,"standby"))
                    fresh=await state(x[2],lambda m:m["paired"] and m["mediaRole"]=="none")
                    self.assertFalse(fresh["mediaReady"])
                    self.assertEqual(fresh["videoSequence"],0)
            finally:
                for pc in peers:await pc.close()
                for t in tasks:await asyncio.wait_for(t,8)

class StdioGuard(unittest.TestCase):
    def test_invalid_request_exits_without_leasing(self):
        import subprocess
        if os.getuid()==0:self.skipTest("Nonroot guard required")
        with tempfile.TemporaryDirectory() as d:
            home=Path(d); root=home/".config"/"mogwai-webrtc-peer";root.mkdir(mode=0o700,parents=True)
            key=generate()
            (root/"identity.key").write_bytes(key.private_bytes_raw());(root/"identity.key").chmod(0o600)
            (root/"trusted-peers.json").write_text(json.dumps({"test-device":pin(generate())}))
            (root/"trusted-peers.json").chmod(0o600)
            result=subprocess.run([sys.executable,str(ROOT/"native-ssh/server/webrtc-signaling-stdio.py")],
                                  input=b'{}\n',env={**os.environ,"HOME":str(home),"MOGWAI_FIXED_SIGNAL":"hostname-v1","PYTHONPATH":str(ROOT/"tools")},
                                  capture_output=True,timeout=10)
            self.assertNotEqual(result.returncode,0)
            self.assertEqual(result.stdout,b"")
            self.assertNotIn(b"Traceback",result.stderr)
            self.assertFalse((root/"signaling.lock").exists())

    @unittest.skipUnless(importlib.util.find_spec("aiortc"),"Install aiortc")
    def test_valid_offer_returns_signed_answer_then_parent_eof_releases(self):
        async def run():
            from aiortc import RTCConfiguration, RTCPeerConnection
            client,key=generate(),generate()
            peer=RTCPeerConnection(RTCConfiguration(iceServers=[]))
            peer.createDataChannel("mogwai-ssh-peer-v1")
            with tempfile.TemporaryDirectory() as d, patch("aioice.ice.get_host_addresses",return_value=["127.0.0.1"]):
                home=Path(d); root=home/".config"/"mogwai-webrtc-peer";root.mkdir(mode=0o700,parents=True)
                (root/"identity.key").write_bytes(key.private_bytes_raw());(root/"identity.key").chmod(0o600)
                (root/"trusted-peers.json").write_text(json.dumps({"test-device":pin(client)}))
                (root/"trusted-peers.json").chmod(0o600)
                proc=await asyncio.create_subprocess_exec(sys.executable,"-c",
                    "import aioice.ice,runpy,sys,os; sys.path.insert(0,os.path.dirname(sys.argv[1])); aioice.ice.get_host_addresses=lambda *a,**k:['127.0.0.1'];sys.argv=[sys.argv[1]];runpy.run_path(sys.argv[0],run_name='__main__')",
                    str(ROOT/"native-ssh/server/webrtc-signaling-stdio.py"),
                    env={**os.environ,"HOME":str(home),"MOGWAI_FIXED_SIGNAL":"hostname-v1","PYTHONPATH":str(ROOT/"tools")},
                    stdin=asyncio.subprocess.PIPE,stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.PIPE)
                try:
                    await peer.setLocalDescription(await peer.createOffer())
                    offer=json.dumps({"schema":"mogwai-ssh-peer-v1","type":"offer","sdp":peer.localDescription.sdp})
                    req=request(client,key,int(time.time()),offer=offer)
                    proc.stdin.write(raw(req)+b"\n");await proc.stdin.drain()
                    a=json.loads(await asyncio.wait_for(proc.stdout.readline(),5))
                    self.assertTrue(msie.verify_attestation(a,sig.public_key(client),sig.ANSWER_CONTEXT))
                    self.assertEqual(json.loads(a["payload"])["requestId"],req["id"])
                    self.assertIsNone(proc.returncode)
                    proc.stdin.close()
                    self.assertEqual(await asyncio.wait_for(proc.wait(),5),0)
                    self.assertEqual(await proc.stdout.read(),b"")
                    with sig.signal_lease(root,"ff"*32,pin=pin(client)):pass
                finally:
                    await peer.close()
                    if proc.returncode is None:proc.kill();await proc.wait()
        if os.getuid()==0:self.skipTest("Nonroot guard required")
        asyncio.run(run())
