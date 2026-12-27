"""Owner-pinned signaling primitives for the fixed hostname peer.

This module has no listener and does not start any process on import. The
future HTTPS gateway must bound requests and hold independently bounded leases for the
whole peer lifetime. The signed offer is only permission to negotiate one
data channel; hostname still requires the existing DTLS-bound MSIE proof.
"""
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import stat
import tempfile
import time

from msie import attest, fingerprint, verify_attestation, sdp_fingerprint
import importlib.util
_spec=importlib.util.spec_from_file_location("mogwai_hostname_peer",Path(__file__).with_name("webrtc-peer.py"))
_peer=importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_peer)
parse_offer, unique_pairs, private_file, read_trusted_peers = (_peer.parse_offer, _peer.unique_pairs, _peer.private_file, _peer.read_trusted_peers)
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

OFFER_CONTEXT = "mogwai.webrtc.hostname.offer.v1"
ANSWER_CONTEXT = "mogwai.webrtc.hostname.answer.v1"
MAX_BODY = 32768
MAX_AGE = 30
FUTURE_SKEW = 5
REPLAY_TTL = 60
MAX_RECENT = 8


def parse_json(raw):
    if not isinstance(raw, bytes) or not 1 <= len(raw) <= MAX_BODY:
        raise ValueError("Invalid signaling size")
    return json.loads(raw.decode("utf-8"), object_pairs_hook=unique_pairs)


def public_key(key):
    return key.public_key().public_bytes_raw().hex()


def existing_identity(root):
    """Never create/rotate the enrolled key as a side effect of signaling."""
    private_root(root)
    key = Ed25519PrivateKey.from_private_bytes(private_file(root / "identity.key", 32))
    return key, read_trusted_peers(root)


def private_root(root):
    info = root.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
        raise ValueError("Unsafe signaling state")


def authenticate_offer(raw, key, pins, now=None):
    now = int(time.time()) if now is None else now
    message = parse_json(raw)
    if not verify_attestation(message, public_key(key), OFFER_CONTEXT):
        raise ValueError("Unauthorized signaling")
    pin = fingerprint(message["publicKey"])
    if pin not in pins:
        raise ValueError("Unauthorized signaling")
    payload = parse_json(message["payload"].encode("utf-8"))
    if (not isinstance(payload, dict) or set(payload) != {"issuedAt", "offer"}
            or type(payload["issuedAt"]) is not int or not now-MAX_AGE <= payload["issuedAt"] <= now+FUTURE_SKEW
            or not isinstance(payload["offer"], str)):
        raise ValueError("Expired or invalid signaling")
    offer = payload["offer"].encode("utf-8")
    # Reject duplicate JSON fields in nested SDP envelope as well.
    parse_json(offer)
    sdp_fingerprint(parse_offer(offer))
    return message["id"], message["publicKey"], pin, offer


def signed_answer(key, recipient, request_id, answer):
    raw = answer.strip()
    value = parse_json(raw)
    if (not isinstance(value, dict) or set(value) != {"schema", "type", "sdp"}
            or value["schema"] != "mogwai-ssh-peer-v1" or value["type"] != "answer"):
        raise ValueError("Invalid answer")
    sdp_fingerprint(value["sdp"])
    # The exact answer bytes and offer id are bound to the server identity.
    payload = json.dumps({"requestId":request_id, "answer":raw.decode("utf-8")}, separators=(",", ":"))
    return attest(key, recipient, ANSWER_CONTEXT, payload)


@contextlib.contextmanager
def locked_file(root, name, wait=0):
    fd = os.open(root/name, os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW|os.O_NONBLOCK, 0o600)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1:
            raise ValueError("Unsafe signaling lock")
        deadline = time.monotonic() + wait
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX|fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise
                time.sleep(.025)
        yield
    finally:
        os.close(fd)


def admit_request(root, request_id, now):
    # Shared with the previous helper versions. Keep this lock only while
    # atomically updating the durable replay/rate ledger; never during ICE.
    with locked_file(root, "signaling.lock", wait=1):
        path=root/"signaling-replay.json"
        try:
            records=parse_json(private_file(path,2048))
        except FileNotFoundError:
            records={}
        import re
        if (not isinstance(records,dict) or len(records)>MAX_RECENT or
                not all(re.fullmatch(r"[a-f0-9]{64}",k) and type(v) is int for k,v in records.items())):
            raise ValueError("Invalid replay state")
        records={k:v for k,v in records.items() if v>=now-REPLAY_TTL}
        if request_id in records or len(records)>=MAX_RECENT:
            raise ValueError("Replay or signaling rate limit")
        records[request_id]=now
        tmpfd,tmp=tempfile.mkstemp(prefix=".signal-replay-",dir=root)
        try:
            with os.fdopen(tmpfd,"wb") as out:
                out.write(json.dumps(records,sort_keys=True,separators=(",",":")).encode("ascii"))
                out.flush();os.fsync(out.fileno())
            os.replace(tmp,path)
            dirfd=os.open(root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
            try:os.fsync(dirfd)
            finally:os.close(dirfd)
        finally:
            if os.path.exists(tmp):os.unlink(tmp)


MAX_ACTIVE = 2


@contextlib.contextmanager
def signal_lease(root: Path, request_id: str, now=None, *, pin: str):
    """Two simultaneous peers, at most one per authenticated MSIE identity.

    Separate lifetime locks from short durable replay admission. File locks
    survive independent subprocesses and automatically release on exit.
    """
    import re
    if not isinstance(request_id,str) or not re.fullmatch(r"[a-f0-9]{64}",request_id):
        raise ValueError("Invalid request id")
    if not isinstance(pin,str) or not re.fullmatch(r"msie:v0:[a-f0-9]{64}",pin):
        raise ValueError("Invalid device pin")
    now = int(time.time()) if now is None else now
    private_root(root)
    with locked_file(root, "signaling-device-"+pin[8:]+".lock"):
        with contextlib.ExitStack() as slots:
            for i in range(MAX_ACTIVE):
                try:
                    slots.enter_context(locked_file(root, f"signaling-slot-{i}.lock"))
                    break
                except BlockingIOError:
                    continue
            else:
                raise BlockingIOError("All peer slots are occupied")
            admit_request(root, request_id, now)
            yield

# Diagnostic events carry only bounded codes, negotiation role, random
# correlation tags and candidate counts. No SDP, addresses, URLs, keys,
# raw errors or user text are accepted or written.
DIAG_SCHEMA="mogwai-direct-diagnostics-v1"
DIAG_EVENTS=frozenset(("start","host","join","pair","offer-local","offer-sent","offer-remote",
    "answer-local","answer-sent","answer-remote","ice-gather","ice","connection","signaling",
    "local-candidates","remote-candidates","candidate-error","stats","channel","proof","heartbeat","stop","failure"))
DIAG_STATES=frozenset(("none","ok","waiting","paired","new","checking","connected","completed","disconnected",
    "failed","closed","gathering","complete","stable","have-local-offer","have-remote-offer","have-local-pranswer",
    "have-remote-pranswer","connecting","open","closing","identity","challenge","verified","timeout","network",
    "broker","pin","sdp","proof","channel","expired","unknown","user","background","host","srflx","prflx","relay",
    "succeeded","in-progress","frozen","other"))
DIAG_ROLES=frozenset(("unknown","offerer","answerer"))


def validate_diagnostic(value):
    import re
    keys={"schema","type","sequence","attempt","pair","role","event","state","counts"}
    if not isinstance(value,dict) or set(value)!=keys or value["schema"]!="mogwai-ssh-peer-v1" or value["type"]!="direct-diagnostic":
        raise ValueError("Invalid diagnostics envelope")
    if (type(value["sequence"]) is not int or not 1<=value["sequence"]<=128 or
        not isinstance(value["attempt"],str) or not re.fullmatch(r"[a-f0-9]{32}",value["attempt"]) or
        not isinstance(value["pair"],str) or not re.fullmatch(r"(?:[a-f0-9]{16})?",value["pair"]) or
        value["role"] not in DIAG_ROLES or value["event"] not in DIAG_EVENTS or value["state"] not in DIAG_STATES or
        not isinstance(value["counts"],list) or len(value["counts"])!=8 or
        not all(type(n) is int and 0<=n<=65535 for n in value["counts"])):
        raise ValueError("Invalid diagnostics fields")
    return {k:value[k] for k in ("sequence","attempt","pair","role","event","state","counts")}


def diagnostic_record(root, device, value, now=None):
    """Keep one bounded, owner-only report per enrolled device; never serve it."""
    if type(device) is not int or not 1<=device<=8:
        raise ValueError("Invalid device slot")
    event=validate_diagnostic(value)
    private_root(root)
    target=root/"direct-diagnostics-v1"
    try:target.mkdir(mode=0o700)
    except FileExistsError:pass
    private_root(target)
    if target.resolve()!=target:raise ValueError("Unsafe diagnostic directory")
    path=target/f"device-{device}.json"
    now=int(time.time()) if now is None else now
    try:
        prior=parse_json(private_file(path,MAX_BODY))
    except FileNotFoundError:
        prior=None
    if prior is not None:
        if (not isinstance(prior,dict) or set(prior)!={"schema","device","events"} or
            prior["schema"]!=DIAG_SCHEMA or prior["device"]!=device or not isinstance(prior["events"],list) or len(prior["events"])>64):
            raise ValueError("Invalid diagnostic state")
        records=prior["events"]
        # Don't carry previous attempts indefinitely; every record is validated again.
        for old in records:
            if not isinstance(old,dict) or type(old.get("receivedAt")) is not int:
                raise ValueError("Invalid diagnostic state")
            validate_diagnostic({"schema":"mogwai-ssh-peer-v1","type":"direct-diagnostic",**{k:v for k,v in old.items() if k!="receivedAt"}})
        records=[r for r in records if r["attempt"]==event["attempt"] and r["receivedAt"]>=now-86400]
        if records and event["sequence"]<=records[-1]["sequence"]:
            return False
    else:records=[]
    records.append({**event,"receivedAt":now})
    data=json.dumps({"schema":DIAG_SCHEMA,"device":device,"events":records[-64:]},sort_keys=True,separators=(",",":")).encode("ascii")
    if len(data)>MAX_BODY:raise ValueError("Diagnostic state oversized")
    fd,tmp=tempfile.mkstemp(prefix=".direct-diagnostics-",dir=target)
    try:
        with os.fdopen(fd,"wb") as out:
            out.write(data);out.flush();os.fsync(out.fileno())
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
    return True


NOTICE_SCHEMA="mogwai-rendezvous-notice-v1"
NOTICE_TTL=8


def pending_join_until(root, device, pins, now):
    """Read only a short-lived, private notice for the authenticated slot."""
    try:
        if type(device) is not int or device not in (1,2) or len(pins)!=2 or type(now) is not int:
            return None
        private_root(root)
        if root.resolve()!=root or read_trusted_peers(root)!=frozenset(pins):
            return None
        notice=parse_json(private_file(root/"rendezvous-notice-v1.json",256))
        if (not isinstance(notice,dict) or set(notice)!={"schema","slot","expiresAt"} or
            notice["schema"]!=NOTICE_SCHEMA or type(notice["slot"]) is not int or notice["slot"]!=device or
            type(notice["expiresAt"]) is not int or not now < notice["expiresAt"] <= now+NOTICE_TTL):
            return None
        return notice["expiresAt"]
    except (OSError,ValueError,TypeError,KeyError,RecursionError):
        return None



# A tiny owner-only rendezvous for harmless shared display cues. Independent
# signed peer subprocesses use the same private, bounded state and lease IDs.
# No device can address a third party or submit arbitrary commands or text.
CUE_TTL = 5

MEDIA_STATES=("playing","paused","buffering","ready","ended")
MEDIA_OPERATIONS=("media-poll","media-leave","media-release","media-play","media-pause")+tuple("media-report-"+v for v in MEDIA_STATES)

VIDEO_OPERATIONS=("video-poll","video-leave","video-request","video-loaded","video-error")
VIDEO_TTL=25
OPEN_VIDEO_OPERATIONS=tuple(v.replace("video-","video-open-",1) for v in VIDEO_OPERATIONS)

def _lantern_state(root, epoch, slot, paired, message, now):
    """One pending input per paired game. Never store a save or game session ID."""
    import re
    path = root / "cue-lantern-v1.json"
    try:
        state = parse_json(private_file(path, 2048))
    except FileNotFoundError:
        state = {}
    before = json.dumps(state, sort_keys=True)
    if state.get("epoch") != epoch:
        state = {}
    if not paired or not epoch:
        if not epoch:
            path.unlink(missing_ok=True)
        return None
    if not state:
        state = dict(epoch=epoch, peers=[], host=None, game=None, key=None,
                     sequence=0, status="idle", input=None, deadline=0)
    if state["status"] == "pending" and now >= state["deadline"]:
        state.update(status="expired", input=None, deadline=0)
    op = message.get("op")
    if message == {"op": "poll"}:
        if slot not in state["peers"]:
            state["peers"].append(slot)
    elif len(state["peers"]) == 2 and message.get("pairEpoch") == epoch:
        data = {k:v for k,v in message.items() if k != "pairEpoch"}
        key, seq = data.get("key"), data.get("sequence")
        host = state["host"]
        if (op == "start" and set(data) == {"op","game","key"} and host in (None,slot)
            and data["game"] in ("zork1","zork2","zork3") and isinstance(key,str)
            and re.fullmatch("[a-f0-9]{32}",key) and key != state["key"]):
            state.update(host=slot, game=data["game"], key=key, sequence=0,
                         status="idle", input=None, deadline=0)
        elif host and key == state["key"]:
            if op == "stop" and slot == host and set(data) == {"op","key"}:
                state.update(host=None, game=None, key=None, sequence=0,
                             status="idle", input=None, deadline=0)
            elif type(seq) is int and 0 < seq < 2**31:
                if (op == "press" and slot != host and state["status"] != "pending"
                    and seq == state["sequence"]+1 and set(data) == {"op","key","sequence","action","command"}):
                    action, command = data["action"], data["command"]
                    if ((action == "move" and isinstance(command,str) and command.strip()
                         and re.fullmatch(r"[ -~]{1,200}",command))
                        or (action in ("games","save","load","settings") and command == "")):
                        state.update(sequence=seq, status="pending", deadline=now+10,
                                     input=dict(action=action, command=command))
                elif (op == "ack" and slot == host and state["status"] == "pending"
                      and seq == state["sequence"] and set(data) == {"op","key","sequence","ok"}
                      and type(data["ok"]) is bool):
                    state.update(status="ok" if data["ok"] else "failed",input=None,deadline=0)
    if before != json.dumps(state,sort_keys=True):
        fd,tmp = tempfile.mkstemp(prefix=".cue-lantern-",dir=root)
        try:
            with os.fdopen(fd,"w") as out:
                json.dump(state,out,separators=(",",":"))
            os.replace(tmp,path)
        finally:
            if os.path.exists(tmp): os.unlink(tmp)
    if len(state["peers"]) != 2:
        return None
    role = "none" if not state["host"] else "host" if state["host"] == slot else "controller"
    return dict(role=role,game=state["game"],key=state["key"],sequence=state["sequence"],
                status=state["status"],input=state["input"] if role == "host" else None)


def cue_bridge(root, device, request_id, action="poll", now=None, media_epoch=None, video_id=None, video_sequence=None, lantern=None):
    import re
    if device not in (1, 2) or not re.fullmatch(r"[a-f0-9]{64}", request_id) or action not in ("poll", "go", "standby", "leave", "layout-poll", "layout-leave", "layout-full", "layout-normal", "layout-lantern")+MEDIA_OPERATIONS+VIDEO_OPERATIONS+OPEN_VIDEO_OPERATIONS:
        raise ValueError("Invalid cue operation")
    open_video = action.startswith("video-open-")
    if open_video: action=action.replace("video-open-","video-",1)
    video = action.startswith("video-")
    media = video or action.startswith("media-")
    extended = media or action.startswith("layout-")
    operation = action.removeprefix("video-") if video else action.removeprefix("media-") if media else action.removeprefix("layout-") if extended else action
    if media_epoch is not None and (not isinstance(media_epoch,str) or not re.fullmatch(r"[a-f0-9]{32}",media_epoch)):
        raise ValueError("Invalid media epoch")
    if (action=="video-request" and (not _peer.video_source(video_id,lantern is not None) or media_epoch is None)
        or action!="video-request" and video_id is not None
        or action in ("video-loaded","video-error") and (type(video_sequence) is not int or not 1<=video_sequence<2**31 or media_epoch is None)
        or action not in ("video-loaded","video-error") and video_sequence is not None):
        raise ValueError("Invalid video operation")
    now = int(time.monotonic()) if now is None else now
    private_root(root)
    with locked_file(root, "cue-bridge-v1.lock", wait=.1):
        path = root / "cue-bridge-v1.json"
        try:
            state = parse_json(private_file(path, 1024))
        except FileNotFoundError:
            state = {"sessions": {}, "cue": "standby"}
        if not isinstance(state, dict) or set(state) != {"sessions", "cue"} or state["cue"] not in ("go", "standby"):
            raise ValueError("Invalid cue state")
        sessions = state["sessions"]
        if not isinstance(sessions, dict) or any(
            k not in ("1","2") or not isinstance(v, list) or len(v) != 2 or
            not isinstance(v[0], str) or not re.fullmatch(r"[a-f0-9]{64}", v[0]) or type(v[1]) is not int
            for k,v in sessions.items()):
            raise ValueError("Invalid cue sessions")
        prior = json.dumps(state, sort_keys=True)
        old_members = {k:v[0] for k,v in sessions.items()}
        sessions = {k:v for k,v in sessions.items() if 0 <= now-v[1] < CUE_TTL}
        slot = str(device)
        known = sessions.get(slot)
        if operation == "leave":
            if known and known[0] == request_id:
                sessions.pop(slot)
        elif operation == "poll":
            sessions[slot] = [request_id, now]
        elif known and known[0] == request_id:
            sessions[slot] = [request_id, now]
        # Never retain a cue across a disconnect, restart, or new pairing.
        if old_members != {k:v[0] for k,v in sessions.items()} or len(sessions) != 2:
            state["cue"] = "standby"
        paired = len(sessions)==2 and sessions.get(slot,[None])[0]==request_id
        if paired and action in ("go","standby"):
            state["cue"] = action
        state["sessions"] = sessions
        current = json.dumps(state, sort_keys=True)
        if current != prior:
            fd,tmp = tempfile.mkstemp(prefix=".cue-bridge-",dir=root)
            try:
                with os.fdopen(fd,"w") as out:
                    out.write(current)
                os.replace(tmp,path)
            finally:
                if os.path.exists(tmp): os.unlink(tmp)
        reply = {"paired": paired, "cue": state["cue"] if paired else "standby"}
        if not extended:
            return reply
        # The two session IDs form a private membership epoch. Only a digest
        # is returned; layout resets with membership and never replays.
        epoch = hashlib.sha256(json.dumps({k:v[0] for k,v in sessions.items()},sort_keys=True).encode()).hexdigest() if len(sessions)==2 else None
        layout_path = root / "cue-layout-v1.json"
        neutral = {"pairEpoch": epoch, "layout": "normal", "layoutSequence": 0}
        try:
            layout = parse_json(private_file(layout_path, 1024))
        except FileNotFoundError:
            layout = neutral.copy()
        if (not isinstance(layout,dict) or set(layout)!=set(neutral) or
            layout["layout"] not in ("normal","full") or type(layout["layoutSequence"]) is not int or
            not 0 <= layout["layoutSequence"] < 2**31 or
            layout["pairEpoch"] is not None and (not isinstance(layout["pairEpoch"],str) or not re.fullmatch(r"[a-f0-9]{64}",layout["pairEpoch"]))):
            raise ValueError("Invalid layout state")
        before = dict(layout)
        if layout["pairEpoch"] != epoch:
            layout = neutral.copy()
        if paired and operation in ("full","normal"):
            # Commands are idempotent; every explicit press has a fresh
            # sequence, including repeating Exit when already normal.
            if layout["layoutSequence"] >= 2**31-1:raise ValueError("Layout sequence exhausted")
            layout["layoutSequence"] += 1
            layout["layout"] = operation
        if layout != before or not layout_path.exists():
            fd,tmp = tempfile.mkstemp(prefix=".cue-layout-",dir=root)
            try:
                with os.fdopen(fd,"w") as out:
                    json.dump(layout,out,separators=(",",":"))
                os.replace(tmp,layout_path)
            finally:
                if os.path.exists(tmp):os.unlink(tmp)
        reply = {**reply, **(layout if paired else {"pairEpoch":None,"layout":"normal","layoutSequence":0})}
        if media:
            reply.update(_media_state(root,epoch,slot,paired,operation,media_epoch))
        if lantern is not None:
            game = _lantern_state(root,epoch,slot,paired,lantern,now)
            if game is not None: reply["lantern"] = game
        if video:
            links = "lantern" in reply
            if operation=="request" and not _peer.video_source(video_id,links):
                raise ValueError("Both devices must support video links")
            reply.update(_video_state(root,epoch,slot,paired,operation,media_epoch,video_id,video_sequence,reply,now,open_video))
        return reply


def _media_state(root,epoch,slot,paired,operation,media_epoch):
    """Called only inside the paired cue lock, never by an unauthenticated peer.

    One explicit watching device owns actual playback state. A fresh host
    claim is confirmed before commands can be sent. The latest bounded command
    has an epoch and sequence; it is not a queue and cannot survive re-pairing.
    No URL, title, video ID or media bytes are collected.
    """
    import re
    path=root/"cue-media-v1.json"
    neutral={"pairEpoch":epoch,"host":None,"mediaEpoch":None,"hostReady":False,
             "playbackState":"unavailable","playbackSequence":0,"playbackCommand":None}
    try:
        state=parse_json(private_file(path,1024))
    except FileNotFoundError:
        state=neutral.copy()
    if (not isinstance(state,dict) or set(state)!=set(neutral) or
        state["host"] not in (None,"1","2") or
        state["pairEpoch"] is not None and (not isinstance(state["pairEpoch"],str) or not re.fullmatch(r"[a-f0-9]{64}",state["pairEpoch"])) or
        state["mediaEpoch"] is not None and (not isinstance(state["mediaEpoch"],str) or not re.fullmatch(r"[a-f0-9]{32}",state["mediaEpoch"])) or
        type(state["hostReady"]) is not bool or state["playbackState"] not in ("unavailable",*MEDIA_STATES) or
        type(state["playbackSequence"]) is not int or not 0<=state["playbackSequence"]<2**31 or
        state["playbackCommand"] not in (None,"play","pause") or
        (state["host"] is None)!=(state["mediaEpoch"] is None) or
        (state["host"] is None and (state["hostReady"] or state["playbackState"]!="unavailable" or state["playbackSequence"]!=0 or state["playbackCommand"] is not None))):
        raise ValueError("Invalid playback state")
    before=dict(state)
    if state["pairEpoch"]!=epoch:state=neutral.copy()
    if paired:
        if operation.startswith("report-"):
            actual=operation.removeprefix("report-")
            if actual not in MEDIA_STATES:raise ValueError("Invalid player state")
            if state["host"] is None and media_epoch is None:
                state.update(host=slot,mediaEpoch=os.urandom(16).hex(),hostReady=False,playbackState=actual)
            elif state["host"]==slot and media_epoch==state["mediaEpoch"]:
                state.update(hostReady=True,playbackState=actual)
        elif operation=="reserve-other" and state["host"] is None:
            state.update(host="2" if slot=="1" else "1",mediaEpoch=os.urandom(16).hex())
        elif operation=="release" and state["host"]==slot and media_epoch==state["mediaEpoch"]:
            state=neutral.copy()
        elif (operation in ("play","pause") and state["hostReady"] and state["host"]!=slot and
              media_epoch==state["mediaEpoch"]):
            if state["playbackSequence"]>=2**31-1:raise ValueError("Playback sequence exhausted")
            state["playbackSequence"]+=1
            state["playbackCommand"]=operation
    if state!=before or not path.exists():
        fd,tmp=tempfile.mkstemp(prefix=".cue-media-",dir=root)
        try:
            with os.fdopen(fd,"w") as out:json.dump(state,out,separators=(",",":"))
            os.replace(tmp,path)
        finally:
            if os.path.exists(tmp):os.unlink(tmp)
    if not paired or state["host"] is None:
        return {"mediaRole":"none","mediaEpoch":None,"mediaReady":False,"playbackState":"unavailable","playbackSequence":0,"playbackCommand":None}
    return {"mediaRole":"host" if state["host"]==slot else "controller",
            "mediaEpoch":state["mediaEpoch"],"mediaReady":state["hostReady"],
            "playbackState":state["playbackState"] if state["hostReady"] else "unavailable",
            "playbackSequence":state["playbackSequence"],"playbackCommand":state["playbackCommand"]}


def _video_state(root,epoch,slot,paired,operation,media_epoch,video_id,video_sequence,media,now,open_video=False):
    """Private one-slot video request, bound to the current pair and player.
    Only both capable members may use it; only the explicit host sees the ID.
    An acknowledgment clears the ID; disconnect/expiry invalidates the request.
    """
    import re
    path=root/("cue-video-open-v1.json" if open_video else "cue-video-v1.json")
    current_epoch=media["mediaEpoch"]
    neutral={"pairEpoch":epoch,"mediaEpoch":current_epoch,"peers":[],"sequence":0,
             "status":"none","id":None,"deadline":0}
    try:
        state=parse_json(private_file(path,4096))
    except FileNotFoundError:
        state=neutral.copy()
    if (not isinstance(state,dict) or set(state)!=set(neutral) or
        state["pairEpoch"] is not None and (not isinstance(state["pairEpoch"],str) or not re.fullmatch(r"[a-f0-9]{64}",state["pairEpoch"])) or
        state["mediaEpoch"] is not None and (not isinstance(state["mediaEpoch"],str) or not re.fullmatch(r"[a-f0-9]{32}",state["mediaEpoch"])) or
        not isinstance(state["peers"],list) or len(state["peers"])>2 or any(x not in ("1","2") for x in state["peers"]) or len(set(state["peers"]))!=len(state["peers"]) or
        type(state["sequence"]) is not int or not 0<=state["sequence"]<2**31 or
        state["status"] not in ("none","pending","loaded","error") or
        type(state["deadline"]) is not int or
        (state["sequence"]==0)!=(state["status"]=="none") or
        (state["status"]=="pending" and (not _peer.video_source(state["id"],True) or state["deadline"]<=0)) or
        (state["status"]!="pending" and (state["id"] is not None or state["deadline"]!=0))):
        raise ValueError("Invalid video state")
    before=dict(state)
    if state["pairEpoch"]!=epoch or state["mediaEpoch"]!=current_epoch or not paired:
        state=neutral.copy()
    if paired and operation=="poll" and slot not in state["peers"]:
        state["peers"]=sorted(state["peers"]+[slot])
    if state["status"]=="pending" and not now<state["deadline"]<=now+VIDEO_TTL:
        state.update(status="error",id=None,deadline=0)
    ready=paired and (open_video or media["mediaReady"]) and len(state["peers"])==2
    # New peers explicitly permit selecting a video on the paired device.
    # Reserve the other device as host only for a fresh request, never on poll.
    if (ready and open_video and operation=="request" and media["mediaRole"]=="none"
        and media_epoch==epoch[:32] and state["status"]!="pending"):
        media.update(_media_state(root,epoch,slot,paired,"reserve-other",None))
        current_epoch=media["mediaEpoch"]
        state.update(mediaEpoch=current_epoch)
        media_epoch=current_epoch
    if ready and media_epoch==current_epoch:
        if operation=="request" and media["mediaRole"]=="controller" and state["status"]!="pending":
            if state["sequence"]>=2**31-1:raise ValueError("Video sequence exhausted")
            state.update(sequence=state["sequence"]+1,status="pending",id=video_id,deadline=now+VIDEO_TTL)
        elif operation in ("loaded","error") and media["mediaRole"]=="host" and state["status"]=="pending" and video_sequence==state["sequence"]:
            state.update(status=operation,id=None,deadline=0)
    if state!=before or not path.exists():
        fd,tmp=tempfile.mkstemp(prefix=".cue-video-",dir=root)
        try:
            with os.fdopen(fd,"w") as out:json.dump(state,out,separators=(",",":"))
            os.replace(tmp,path)
        finally:
            if os.path.exists(tmp):os.unlink(tmp)
    return {"videoReady":ready,"videoSequence":state["sequence"] if ready else 0,
            "videoStatus":state["status"] if ready else "none",
            "videoId":state["id"] if ready and media["mediaRole"]=="host" and state["status"]=="pending" else None}


async def serve_signed(raw, write_answer, key, pins, root):
    """Authenticate and lease before ICE, then maintain original peer lifetime.

    `write_answer` is a nonblocking callback supplying one signed JSON
    response; the caller owns timeout/cancellation of the task. It must never
    treat the signed answer as evidence that the channel has connected.
    """
    import asyncio
    request_id, recipient, pin, offer=authenticate_offer(raw,key,pins)
    with signal_lease(root,request_id,pin=pin):
        reader=asyncio.StreamReader(limit=_peer.MAX_SIGNAL)
        reader.feed_data(offer+b"\n")
        try:
            device=sorted(pins).index(pin)+1
            await _peer.serve(reader,lambda answer:write_answer(signed_answer(key,recipient,request_id,answer)),(key,{pin}),
                              diagnostics=lambda event: diagnostic_record(root,device,event),
                              join_notice=lambda now: pending_join_until(root,device,pins,now),
                              cue=(lambda action, epoch=None, video_id=None, video_sequence=None, lantern=None: cue_bridge(root,device,request_id,action,media_epoch=epoch,video_id=video_id,video_sequence=video_sequence,lantern=lantern)) if len(pins)==2 else None)
        finally:
            reader.feed_eof()
