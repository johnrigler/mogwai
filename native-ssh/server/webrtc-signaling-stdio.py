#!/usr/bin/env python3
"""Fixed, owner-only signed offer/answer subprocess for an HTTP gateway.

Accept one JSON line; emit one signed answer line. Keep stdin open until
the peer closes. Parent EOF/cancellation stops peer; no additional commands.
Run only through the owner's reviewed fixed launcher, not as a network server.
"""
import asyncio
import json
import os
from pathlib import Path
import sys

from webrtc_signaling import existing_identity, public_key, serve_signed, MAX_BODY

async def run_stdio(root):
    key,pins=existing_identity(root)
    reader=asyncio.StreamReader(limit=MAX_BODY)
    transport,_=await asyncio.get_running_loop().connect_read_pipe(lambda:asyncio.StreamReaderProtocol(reader),sys.stdin.buffer)
    peer=None
    eof=None
    try:
        raw=await asyncio.wait_for(reader.readline(),5)
        if not raw.endswith(b"\n") or len(raw)>MAX_BODY:
            raise ValueError("Invalid envelope")
        def answer(value):
            data=json.dumps(value,separators=(",",":")).encode("utf-8")
            if len(data)+1>MAX_BODY:raise ValueError("Oversized signed answer")
            sys.stdout.buffer.write(data+b"\n");sys.stdout.buffer.flush()
        peer=asyncio.create_task(serve_signed(raw,answer,key,pins,root))
        eof=asyncio.create_task(reader.read(1))
        done,_=await asyncio.wait({peer,eof},timeout=265,return_when=asyncio.FIRST_COMPLETED)
        if peer in done:await peer
        elif eof not in done:raise TimeoutError("Session timed out")
    finally:
        for task in (peer,eof):
            if task:task.cancel()
        await asyncio.gather(*(task for task in (peer,eof) if task),return_exceptions=True)
        transport.close()


def main():
    if os.getuid()==0 or len(sys.argv)!=1 or os.environ.get("MOGWAI_FIXED_SIGNAL")!="hostname-v1":
        return 77
    try:
        asyncio.run(run_stdio(Path.home()/".config"/"mogwai-webrtc-peer"))
    except Exception:
        # Never echo an offer, public client pin, full exception or credentials.
        print("Signed signaling unavailable.",file=sys.stderr)
        return 1
    return 0

if __name__=="__main__":
    raise SystemExit(main())
