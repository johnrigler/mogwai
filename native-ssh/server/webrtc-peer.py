#!/usr/bin/env python3
"""Single-session WebRTC peer, explicitly enrolled via SSH.

Transport smoke mode is inert; separate MSIE mode grants only a fixed
hostname response or bounded remote heartbeat after mutual proof and a locally enrolled peer fingerprint.
No shell, filesystem, or media commands.
"""
import asyncio
import json
import os
import re
import socket
import secrets
import time
import stat
from pathlib import Path
import sys

SCHEMA = "mogwai-ssh-peer-v1"
COMMAND = SCHEMA
MAX_SIGNAL = 65536
SIGNAL_TIMEOUT = 15
SESSION_TIMEOUT = 60
HEARTBEAT_INTERVAL = 3
HEARTBEAT_ACK_TIMEOUT = 12
HEARTBEAT_RESUME_GRACE = 120
HEARTBEAT_MAX_PENDING = 4
JOIN_NOTICE_TTL = 8
HEARTBEAT_LIMIT = 60
HEARTBEAT_SESSION_TIMEOUT = HEARTBEAT_INTERVAL * HEARTBEAT_LIMIT + 5
LABEL = SCHEMA


def parse_offer(raw):
    if not isinstance(raw, bytes) or not 1 <= len(raw) <= MAX_SIGNAL:
        raise ValueError("Invalid offer size")
    value = json.loads(raw)
    if (not isinstance(value, dict) or set(value) != {"schema", "type", "sdp"}
            or value["schema"] != SCHEMA or value["type"] != "offer"
            or not isinstance(value["sdp"], str)):
        raise ValueError("Invalid offer")
    sdp = value["sdp"]
    media = [line for line in sdp.splitlines() if line.startswith("m=")]
    if len(media) != 1 or not re.fullmatch(
            r"m=application [0-9]{1,5} UDP/DTLS/SCTP webrtc-datachannel", media[0]):
        raise ValueError("Only one data channel section allowed")
    if any(line.startswith("a=crypto:") for line in sdp.splitlines()):
        raise ValueError("Invalid cryptographic transport")
    return sdp


def response(raw):
    """This unauthenticated application transport can only echo a fixed literal."""
    if not isinstance(raw, str) or len(raw) > 256:
        return None
    try:
        value = json.loads(raw)
    except (ValueError, TypeError):
        return None
    if value == {"schema": SCHEMA, "type": "transport-test"}:
        return json.dumps({"schema": SCHEMA, "type": "transport-ok"}, separators=(",", ":"))
    return None


def video_source(value, links=False):
    if not isinstance(value,str):
        return False
    if re.fullmatch(r"[A-Za-z0-9_-]{11}",value):
        return True
    return bool(links and len(value)<=2048 and re.fullmatch(
        r"https://[a-z0-9.-]+\.[a-z][a-z0-9-]+/[!-~]*",value) and "\\" not in value)


async def serve(reader, write_answer, identity=None, diagnostics=None, join_notice=None, cue=None):
    from aiortc import RTCConfiguration, RTCPeerConnection, RTCSessionDescription

    peer = RTCPeerConnection(RTCConfiguration(iceServers=[]))
    finished = asyncio.Event()
    attached = False
    heartbeat_started = asyncio.Event()
    heartbeat_task = None
    live_heartbeat = False
    diagnostic_mode = False
    notice_mode = False
    cue_mode = False
    layout_mode = False
    media_mode = False
    video_mode = False
    open_video = False
    last_video_action = 0.0
    last_media_action = 0.0
    last_media_report = 0.0
    cue_task = None
    last_cue_action = 0.0
    diagnostic_count = 0
    sent_sequence = 0
    ack_sequence = 0
    last_ack = 0.0
    ack_event = asyncio.Event()

    async def heartbeat(channel):
        # All values come from the remote host. Live mode has no wall-clock
        # cap: it runs only as long as an authenticated client acknowledges
        # the actual messages and the WebRTC channel remains open.
        nonlocal sent_sequence
        try:
            while live_heartbeat or sent_sequence < HEARTBEAT_LIMIT:
                if channel.readyState != "open" or finished.is_set():
                    return
                if live_heartbeat:
                    elapsed = time.monotonic() - last_ack
                    if elapsed >= HEARTBEAT_RESUME_GRACE:
                        return
                    if elapsed >= HEARTBEAT_ACK_TIMEOUT or sent_sequence - ack_sequence >= HEARTBEAT_MAX_PENDING:
                        # Android may suspend JavaScript while SCTP survives.
                        # Keep the authenticated channel for a bounded grace,
                        # but never enqueue more than four unacknowledged
                        # readings. A genuine next ACK wakes it immediately.
                        ack_event.clear()
                        try:
                            await asyncio.wait_for(ack_event.wait(), HEARTBEAT_RESUME_GRACE - elapsed)
                        except asyncio.TimeoutError:
                            return
                        continue
                sent_sequence += 1
                value = secrets.randbelow(1_000_000)
                generated_at = int(time.time())
                frame={"schema": SCHEMA, "type": "heartbeat-result", "sequence": sent_sequence,
                       "value": value, "generatedAt": generated_at}
                if notice_mode:
                    pending=None
                    try:
                        expiry=join_notice(generated_at)
                        if type(expiry) is int and generated_at < expiry <= generated_at+JOIN_NOTICE_TTL:
                            pending=expiry
                    except (OSError,ValueError,TypeError,KeyError,RecursionError):
                        pass
                    frame["pendingJoinUntil"]=pending
                channel.send(json.dumps(frame))
                await asyncio.sleep(HEARTBEAT_INTERVAL)
        finally:
            finished.set()


    async def bridge(channel):
        game = {"lantern":{"op":"poll"}} if layout_mode and getattr(channel,"protocol","")=="mogwai-controls-v1" else {}
        last_state = None
        sent_at = 0.0
        try:
            while channel.readyState == "open" and not finished.is_set():
                active = time.monotonic()-last_ack < HEARTBEAT_ACK_TIMEOUT and sent_sequence-ack_sequence < HEARTBEAT_MAX_PENDING
                try:
                    state = cue(("video-open-" if open_video else "video-" if video_mode else "media-" if media_mode else "layout-" if layout_mode else "") + ("poll" if active else "leave"), **game)
                except (OSError,ValueError,TypeError):
                    state = {"paired": False, "cue": "standby"}
                    if layout_mode:state.update({"pairEpoch":None,"layout":"normal","layoutSequence":0})
                    if media_mode:state.update({"mediaRole":"none","mediaEpoch":None,"mediaReady":False,"playbackState":"unavailable","playbackSequence":0,"playbackCommand":None})
                    if video_mode:state.update({"videoReady":False,"videoSequence":0,"videoStatus":"none","videoId":None})
                # State only, not a command queue. Bound writes and buffering.
                if active and channel.bufferedAmount < 4096 and (state != last_state or time.monotonic()-sent_at >= 3):
                    channel.send(json.dumps({"schema": SCHEMA, "type": "cue-state", **state}))
                    last_state, sent_at = state, time.monotonic()
                await asyncio.sleep(.25)
        finally:
            try:
                cue("video-open-leave" if open_video else "video-leave" if video_mode else "media-leave" if media_mode else "layout-leave" if layout_mode else "leave", **game)
            except (OSError,ValueError,TypeError):
                pass

    @peer.on("datachannel")
    def channel_open(channel):
        nonlocal attached
        if attached or channel.label != LABEL or not channel.ordered:
            channel.close()
            return
        attached = True
        count = 0
        session = None
        if identity is not None:
            from msie import Session, sdp_fingerprint, fingerprint
            key, pins = identity
            trusted = frozenset([pins] if isinstance(pins,str) else pins)
            if not 1 <= len(trusted) <= 8 or not all(is_pin(pin) for pin in trusted):
                channel.close()
                return
            session = Session(key, "answerer", sdp_fingerprint(peer.localDescription.sdp),
                              sdp_fingerprint(peer.remoteDescription.sdp), None)

            @channel.on("open")
            def open():
                channel.send(json.dumps(session.identity(), separators=(",", ":")))
            if channel.readyState == "open":
                open()

        @channel.on("message")
        def message(raw):
            nonlocal count, heartbeat_task, live_heartbeat, ack_sequence, last_ack, diagnostic_mode, diagnostic_count, notice_mode, cue_mode, layout_mode, media_mode, cue_task, last_cue_action, last_media_action, last_media_report, video_mode, last_video_action, open_video
            try:
                if live_heartbeat:
                    if not session or not session.authorized or not isinstance(raw,str) or len(raw)>(4096 if getattr(channel,"protocol","")=="mogwai-controls-v1" else 1024):
                        raise ValueError("Invalid acknowledgment")
                    value=json.loads(raw)
                    if layout_mode and getattr(channel,"protocol","")=="mogwai-controls-v1" and isinstance(value,dict) and value.get("type")=="lantern":
                        if (set(value)!={"schema","type","pairEpoch","message"} or value["schema"]!=SCHEMA
                            or not isinstance(value["pairEpoch"],str) or not re.fullmatch(r"[a-f0-9]{64}",value["pairEpoch"])
                            or not isinstance(value["message"],dict) or "pairEpoch" in value["message"]):
                            raise ValueError("Invalid Lantern message")
                        if time.monotonic()-last_ack < HEARTBEAT_ACK_TIMEOUT and sent_sequence-ack_sequence < HEARTBEAT_MAX_PENDING:
                            try:cue("layout-lantern",lantern={**value["message"],"pairEpoch":value["pairEpoch"]})
                            except (OSError,ValueError,TypeError):pass
                        return
                    if cue_mode and isinstance(value,dict) and value.get("type")=="cue-set":
                        if set(value)!={"schema","type","cue"} or value["schema"]!=SCHEMA or value["cue"] not in ("go","standby"):
                            raise ValueError("Invalid cue")
                        if time.monotonic()-last_ack < HEARTBEAT_ACK_TIMEOUT and time.monotonic()-last_cue_action >= .25:
                            last_cue_action=time.monotonic()
                            try:
                                cue(value["cue"])
                            except (OSError,ValueError,TypeError):
                                pass
                        return
                    if layout_mode and isinstance(value,dict) and value.get("type")=="cue-layout":
                        if set(value)!={"schema","type","layout"} or value["schema"]!=SCHEMA or value["layout"] not in ("full","normal"):
                            raise ValueError("Invalid layout cue")
                        if time.monotonic()-last_ack < HEARTBEAT_ACK_TIMEOUT and time.monotonic()-last_cue_action >= .25:
                            last_cue_action=time.monotonic()
                            try:cue("layout-"+value["layout"])
                            except (OSError,ValueError,TypeError):pass
                        return
                    if video_mode and isinstance(value,dict) and value.get("type") in ("video-request","video-result"):
                        kind=value["type"]
                        epoch=value.get("epoch")
                        keys={"schema","type","epoch"}|({"id"} if kind=="video-request" else {"sequence","status"})
                        if (set(value)!=keys or value["schema"]!=SCHEMA or not isinstance(epoch,str) or not re.fullmatch(r"[a-f0-9]{32}",epoch) or
                            (kind=="video-request" and (not video_source(value["id"],getattr(channel,"protocol","")=="mogwai-controls-v1"))) or
                            (kind=="video-result" and (type(value["sequence"]) is not int or not 1<=value["sequence"]<2**31 or value["status"] not in ("loaded","error")))):
                            raise ValueError("Invalid video message")
                        now=time.monotonic()
                        if now-last_ack<HEARTBEAT_ACK_TIMEOUT and now-last_video_action>=.25:
                            last_video_action=now
                            try:
                                if kind=="video-request":cue("video-open-request" if open_video else "video-request",epoch,video_id=value["id"], **({"lantern":{"op":"poll"}} if getattr(channel,"protocol","")=="mogwai-controls-v1" else {}))
                                else:cue(("video-open-" if open_video else "video-")+value["status"],epoch,video_sequence=value["sequence"])
                            except (OSError,ValueError,TypeError):pass
                        return
                    if media_mode and isinstance(value,dict) and value.get("type") in ("media-report","media-release","media-command"):
                        kind=value["type"]
                        epoch=value.get("epoch")
                        keys={"schema","type","epoch"}|({"state"} if kind=="media-report" else {"command"} if kind=="media-command" else set())
                        if (set(value)!=keys or value["schema"]!=SCHEMA or
                            (epoch is not None and (not isinstance(epoch,str) or not re.fullmatch(r"[a-f0-9]{32}",epoch))) or
                            (kind!="media-report" and epoch is None) or
                            (kind=="media-report" and value["state"] not in ("playing","paused","buffering","ready","ended")) or
                            (kind=="media-command" and value["command"] not in ("play","pause"))):
                            raise ValueError("Invalid playback message")
                        if time.monotonic()-last_ack < HEARTBEAT_ACK_TIMEOUT:
                            now=time.monotonic()
                            try:
                                if kind=="media-report" and now-last_media_report>=.1:
                                    last_media_report=now;cue("media-report-"+value["state"],epoch)
                                elif kind=="media-release" and now-last_media_report>=.1:
                                    last_media_report=now;cue("media-release",epoch)
                                elif kind=="media-command" and now-last_media_action>=.25:
                                    last_media_action=now;cue("media-"+value["command"],epoch)
                            except (OSError,ValueError,TypeError):pass
                        return
                    if diagnostic_mode and isinstance(value,dict) and value.get("type")=="direct-diagnostic":
                        diagnostic_count+=1
                        stored=False
                        if diagnostic_count<=128:
                            try:
                                stored=bool(diagnostics(value))
                            except (OSError,ValueError,TypeError,KeyError,RecursionError):
                                pass
                        # Telemetry failure must not interfere with heartbeat ACKs.
                        seq=value.get("sequence")
                        if type(seq) is int and 1<=seq<=128:
                            channel.send(json.dumps({"schema":SCHEMA,"type":"diagnostic-result","sequence":seq,"stored":stored}))
                        return
                    if (len(raw)>256 or not isinstance(value,dict) or set(value)!={"schema","type","sequence"} or
                        value["schema"]!=SCHEMA or value["type"]!="heartbeat-ack" or
                        type(value["sequence"]) is not int or value["sequence"]!=ack_sequence+1 or
                        value["sequence"]>sent_sequence):
                        raise ValueError("Invalid acknowledgment")
                    ack_sequence=value["sequence"]
                    last_ack=time.monotonic()
                    ack_event.set()
                    return
                count += 1
                if session is None:
                    answer = response(raw) if count == 1 else None
                else:
                    if not isinstance(raw, str) or len(raw) > 4096 or count > 4:
                        raise ValueError("Invalid request")
                    value = json.loads(raw)
                    kind = value.get("type")
                    if kind == "IDENTITY":
                        challenge = session.receive_identity(value)
                        # Select only a pre-enrolled pin. Public-key possession
                        # still requires the signed fresh challenge proof.
                        pin = fingerprint(session.peer_pub)
                        if pin not in trusted:
                            raise ValueError("Unknown peer")
                        session.trusted_fingerprint = pin
                        answer = json.dumps(challenge)
                    elif kind == "CHALLENGE":
                        answer = json.dumps(session.receive_challenge(value))
                    elif kind == "PROOF":
                        if not session.receive_proof(value):
                            raise ValueError("Unknown peer")
                        return
                    elif (session.authorized and count == 4 and
                          value in ({"schema": SCHEMA, "type": "heartbeat"},{"schema": SCHEMA, "type": "heartbeat-live"},
                                    {"schema": SCHEMA, "type": "heartbeat-live-diagnostic"},{"schema": SCHEMA, "type": "heartbeat-live-notice"},
                                    {"schema": SCHEMA, "type": "heartbeat-live-diagnostic-notice"},
                                    {"schema": SCHEMA, "type": "heartbeat-live-cue"},
                                    {"schema": SCHEMA, "type": "heartbeat-live-cue-layout"},
                                    {"schema": SCHEMA, "type": "heartbeat-live-media"},
                                    {"schema": SCHEMA, "type": "heartbeat-live-video"},
                                    {"schema": SCHEMA, "type": "heartbeat-live-video-open"})):
                        open_video=value["type"]=="heartbeat-live-video-open"
                        video_mode=value["type"]=="heartbeat-live-video" or open_video
                        media_mode=value["type"]=="heartbeat-live-media" or video_mode
                        layout_mode=value["type"]=="heartbeat-live-cue-layout" or media_mode
                        cue_mode=value["type"]=="heartbeat-live-cue" or layout_mode
                        if cue_mode and cue is None:
                            raise ValueError("Cue bridge unavailable")
                        diagnostic_mode=value["type"] in ("heartbeat-live-diagnostic","heartbeat-live-diagnostic-notice")
                        notice_mode=value["type"] in ("heartbeat-live-notice","heartbeat-live-diagnostic-notice")
                        if notice_mode and join_notice is None:
                            raise ValueError("Join notice unavailable")
                        if diagnostic_mode and diagnostics is None:
                            raise ValueError("Diagnostics unavailable")
                        live_heartbeat=value["type"]!="heartbeat"
                        if diagnostic_mode:
                            channel.send(json.dumps({"schema":SCHEMA,"type":"diagnostic-ready"}))
                        last_ack=time.monotonic()
                        heartbeat_started.set()
                        heartbeat_task = asyncio.create_task(heartbeat(channel))
                        if cue_mode:
                            cue_task = asyncio.create_task(bridge(channel))
                        return
                    elif (session.authorized and count == 4 and
                          value == {"schema": SCHEMA, "type": "hostname"}):
                        answer = json.dumps({"schema": SCHEMA, "type": "hostname-result",
                                             "hostname": socket.gethostname()[:255]})
                    elif (session.authorized and count == 4 and
                          isinstance(value,dict) and set(value)=={"schema","type","cryptoIdentity"} and
                          value["schema"] == SCHEMA and value["type"] == "hostname"):
                        from crypto_identity import verify_link
                        address = verify_link(value["cryptoIdentity"], session.peer_pub, session.local_pub)
                        if not address:
                            raise ValueError("Crypto identity proof rejected")
                        answer = json.dumps({"schema": SCHEMA, "type": "hostname-result",
                                             "hostname": socket.gethostname()[:255], "cryptoAddress": address})
                    else:
                        raise ValueError("Unauthorized request")
                if answer is None:
                    channel.close()
                elif channel.readyState == "open":
                    channel.send(answer)
            except (ValueError, AttributeError, TypeError):
                channel.close()

        @channel.on("close")
        def close():
            finished.set()

    @peer.on("connectionstatechange")
    async def state():
        if peer.connectionState in ("failed", "closed"):
            finished.set()

    eof_task = finished_task = heartbeat_wait = None
    try:
        raw = await asyncio.wait_for(reader.readline(), SIGNAL_TIMEOUT)
        sdp = parse_offer(raw)
        await asyncio.wait_for(peer.setRemoteDescription(RTCSessionDescription(sdp, "offer")), SIGNAL_TIMEOUT)
        await asyncio.wait_for(peer.setLocalDescription(await peer.createAnswer()), SIGNAL_TIMEOUT)
        answer = json.dumps({"schema": SCHEMA, "type": "answer", "sdp": peer.localDescription.sdp},
                            separators=(",", ":")).encode("utf-8")
        if len(answer) > MAX_SIGNAL:
            raise ValueError("Answer too large")
        write_answer(answer + b"\n")
        # A second line or EOF ends the session; no further signaling or commands.
        eof_task = asyncio.create_task(reader.read(1))
        finished_task = asyncio.create_task(finished.wait())
        heartbeat_wait = asyncio.create_task(heartbeat_started.wait())
        done, _ = await asyncio.wait((eof_task, finished_task, heartbeat_wait), timeout=SESSION_TIMEOUT,
                                     return_when=asyncio.FIRST_COMPLETED)
        if heartbeat_wait in done and eof_task not in done and finished_task not in done:
            await asyncio.wait((eof_task, finished_task), timeout=None if live_heartbeat else HEARTBEAT_SESSION_TIMEOUT,
                               return_when=asyncio.FIRST_COMPLETED)
    finally:
        for task in (eof_task, finished_task, heartbeat_wait, heartbeat_task, cue_task):
            if task:
                task.cancel()
        await asyncio.gather(*(t for t in (eof_task, finished_task, heartbeat_wait, heartbeat_task, cue_task) if t), return_exceptions=True)
        await peer.close()


async def run_stdio(identity=None):
    loop = asyncio.get_running_loop()
    reader = asyncio.StreamReader(limit=MAX_SIGNAL)
    transport, _ = await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(reader), sys.stdin.buffer)
    try:
        def write_answer(raw):
            sys.stdout.buffer.write(raw)
            sys.stdout.buffer.flush()
        await serve(reader, write_answer, identity)
    finally:
        transport.close()


def is_pin(pin):
    return isinstance(pin, str) and re.fullmatch(r"msie:v0:[0-9a-f]{64}", pin) is not None


def unique_pairs(pairs):
    out={}
    for k,v in pairs:
        if k in out:
            raise ValueError("Duplicate trust label")
        out[k]=v
    return out


def parse_trusted_peers(raw):
    if not isinstance(raw, bytes) or len(raw)>2048:
        raise ValueError("Invalid trust list")
    value=json.loads(raw, object_pairs_hook=unique_pairs)
    if not isinstance(value,dict) or not 1<=len(value)<=8:
        raise ValueError("Invalid trust list")
    if not all(isinstance(label,str) and re.fullmatch(r"[a-z][a-z0-9-]{0,31}",label) and is_pin(pin)
               for label,pin in value.items()) or len(set(value.values()))!=len(value):
        raise ValueError("Invalid label or duplicate pin")
    return value


def private_file(path, maximum):
    fd=os.open(path, os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,"rb") as stream:
        info=os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or stat.S_IMODE(info.st_mode)!=0o600 or info.st_nlink!=1 or info.st_size>maximum:
            raise ValueError("Unsafe trust file")
        data=stream.read(maximum+1)
        if len(data)>maximum:
            raise ValueError("Oversized trust file")
        return data


def read_trusted_peers(home):
    multi=home/"trusted-peers.json"
    legacy=home/"trusted-peer"
    if multi.exists() or multi.is_symlink():
        if legacy.exists() or legacy.is_symlink():
            raise ValueError("Ambiguous trust configuration")
        return frozenset(parse_trusted_peers(private_file(multi,2048)).values())
    # Single-pin legacy installations are read-only compatible.
    pin=private_file(legacy,80).decode("ascii").strip()
    if not is_pin(pin):
        raise ValueError("Invalid peer pin")
    return frozenset([pin])


def configured_identity():
    from msie import load_or_create_key
    home = Path.home() / ".config" / "mogwai-webrtc-peer"
    info = home.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
        raise ValueError("Unsafe configuration")
    key = home / "identity.key"
    # Existing explicit enrollment only, no implicit first-contact creation.
    if not key.is_file() or key.is_symlink():
        raise ValueError("No enrolled identity")
    pins=read_trusted_peers(home)
    return load_or_create_key(key),pins


def main():
    # Separate enrollment, not an addition to the existing native mail key.
    command = os.environ.get("SSH_ORIGINAL_COMMAND")
    if os.getuid() == 0 or command not in (COMMAND, "mogwai-webrtc-msie-v0") or len(sys.argv) != 1:
        return 77
    try:
        asyncio.run(run_stdio(configured_identity() if command == "mogwai-webrtc-msie-v0" else None))
    except (ImportError, ValueError, OSError, asyncio.TimeoutError):
        print("WebRTC transport test unavailable.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
