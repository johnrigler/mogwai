#!/usr/bin/env python3
"""Single-session WebRTC peer, explicitly enrolled via SSH.

Transport smoke mode is inert; separate MSIE mode grants only a fixed
hostname response after mutual proof and a locally enrolled peer fingerprint.
No shell, filesystem, or media commands.
"""
import asyncio
import json
import os
import re
import socket
import stat
from pathlib import Path
import sys

SCHEMA = "mogwai-ssh-peer-v1"
COMMAND = SCHEMA
MAX_SIGNAL = 65536
SIGNAL_TIMEOUT = 15
SESSION_TIMEOUT = 60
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


async def serve(reader, write_answer, identity=None):
    from aiortc import RTCConfiguration, RTCPeerConnection, RTCSessionDescription

    peer = RTCPeerConnection(RTCConfiguration(iceServers=[]))
    finished = asyncio.Event()
    attached = False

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
            from msie import Session, sdp_fingerprint
            key, pin = identity
            session = Session(key, "answerer", sdp_fingerprint(peer.localDescription.sdp),
                              sdp_fingerprint(peer.remoteDescription.sdp), pin)

            @channel.on("open")
            def open():
                channel.send(json.dumps(session.identity(), separators=(",", ":")))
            if channel.readyState == "open":
                open()

        @channel.on("message")
        def message(raw):
            nonlocal count
            count += 1
            try:
                if session is None:
                    answer = response(raw) if count == 1 else None
                else:
                    if not isinstance(raw, str) or len(raw) > 4096 or count > 4:
                        raise ValueError("Invalid request")
                    value = json.loads(raw)
                    kind = value.get("type")
                    if kind == "IDENTITY":
                        answer = json.dumps(session.receive_identity(value))
                    elif kind == "CHALLENGE":
                        answer = json.dumps(session.receive_challenge(value))
                    elif kind == "PROOF":
                        if not session.receive_proof(value):
                            raise ValueError("Unknown peer")
                        return
                    elif (session.authorized and count == 4 and
                          value == {"schema": SCHEMA, "type": "hostname"}):
                        answer = json.dumps({"schema": SCHEMA, "type": "hostname-result",
                                             "hostname": socket.gethostname()[:255]})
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

    eof_task = finished_task = None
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
        await asyncio.wait((eof_task, finished_task), timeout=SESSION_TIMEOUT,
                           return_when=asyncio.FIRST_COMPLETED)
    finally:
        for task in (eof_task, finished_task):
            if task:
                task.cancel()
        await asyncio.gather(*(t for t in (eof_task, finished_task) if t), return_exceptions=True)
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


def configured_identity():
    from msie import load_or_create_key
    home = Path.home() / ".config" / "mogwai-webrtc-peer"
    info = home.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
        raise ValueError("Unsafe configuration")
    key = home / "identity.key"
    # Existing explicit enrollment only, no implicit first-contact key creation.
    if not key.is_file():
        raise ValueError("No enrolled identity")
    fd = os.open(home / "trusted-peer", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o600 or info.st_size > 80:
            raise ValueError("Unsafe trust file")
        pin = stream.read(81).decode("ascii").strip()
    if not re.fullmatch(r"msie:v0:[0-9a-f]{64}", pin):
        raise ValueError("Invalid peer pin")
    return load_or_create_key(key), pin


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
