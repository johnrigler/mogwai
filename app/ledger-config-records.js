(function(root) {
  "use strict";
  // Offline, root-authorized preview only. Never queries a ledger or applies
  // an endpoint, permission, key, revocation, code or content automatically.
  const DOMAIN = "mogwai-msie-config-v0/record";
  const MAX_RECORDS = 128;
  const MAX_BYTES = 4096;
  const ZERO = "0".repeat(64);
  const hex = (value, length) => typeof value === "string" && value.length === length && /^[0-9a-f]+$/.test(value);
  const name = value => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(value);
  const ascii = value => typeof value === "string" && /^[ -~]+$/.test(value);
  const fingerprint = value => typeof value === "string" && /^msie:v0:[0-9a-f]{64}$/.test(value);
  const fail = message => { throw Error(message); };
  const bytes = value => new TextEncoder().encode(value);
  const fromHex = value => Uint8Array.from(value.match(/../g), pair => parseInt(pair, 16));
  const toHex = array => [...new Uint8Array(array)].map(value=>value.toString(16).padStart(2, "0")).join("");
  async function digest(value) {
    return toHex(await root.crypto.subtle.digest("SHA-256", value));
  }
  async function identity(publicKey) {
    if (!hex(publicKey, 64)) fail("Invalid public key");
    return "msie:v0:" + await digest(fromHex(publicKey));
  }
  function endpoint(value) {
    if (!ascii(value) || value.length > 512 || !value.startsWith("https://")) return false;
    try {
      const url = new URL(value);
      return url.href === value && !url.username && !url.password && !url.search && !url.hash;
    } catch { return false; }
  }
  // No arbitrary objects, parameters, freeform URLs or secret fields.
  // CID syntax is a placeholder preview, not content verification.
  function payloadValid(kind, payload, issuer) {
    if (!Array.isArray(payload) || payload.length !== 2 || !name(payload[0])) return false;
    const value = payload[1];
    switch (kind) {
      case "identity": return typeof value === "string" && value === issuer;
      case "endpoint": return endpoint(value);
      case "service": return ["camera","screen","audio","files","shell","media"].includes(value);
      case "content": return typeof value === "string" && /^b[a-z2-7]{20,120}$/.test(value);
      case "delegation": case "revocation": return fingerprint(value) && value !== issuer;
      default: return false;
    }
  }
  function validUnsigned(record) {
    if (!Array.isArray(record) || record.length !== 8) fail("Invalid record shape");
    const [domain, owner, pub, seq, prev, kind, payload, stream] = record;
    if (domain !== DOMAIN || !fingerprint(owner) || !hex(pub,64) ||
        !Number.isSafeInteger(seq) || seq < 1 || !hex(prev,64) ||
        (seq === 1) !== (prev === ZERO) || !name(stream) ||
        !payloadValid(kind,payload,owner)) fail("Invalid record fields");
    return record;
  }
  function signingBytes(record) {
    return bytes(JSON.stringify(validUnsigned(record)));
  }
  async function verify(wire, trustedRoot, stream) {
    if (typeof wire !== "string" || wire.length > MAX_BYTES || !ascii(wire)) fail("Invalid wire size/encoding");
    if (!hex(trustedRoot,64) || !name(stream)) fail("Explicit root and stream required");
    let envelope;
    try { envelope = JSON.parse(wire); } catch { fail("Invalid JSON"); }
    if (!Array.isArray(envelope) || envelope.length !== 2 ||
        !hex(envelope[1],128) || JSON.stringify(envelope) !== wire) fail("Noncanonical envelope");
    const [record, sig] = envelope;
    validUnsigned(record);
    if (record[2] !== trustedRoot || record[1] !== await identity(trustedRoot) || record[7] !== stream)
      fail("Untrusted issuer or wrong stream");
    const key = await root.crypto.subtle.importKey("raw", fromHex(trustedRoot), "Ed25519", false, ["verify"]);
    if (!await root.crypto.subtle.verify("Ed25519", key, fromHex(sig), signingBytes(record))) fail("Invalid signature");
    return {record, digest: await digest(bytes(wire))};
  }
  // Anchor MUST originate in local trusted state. This is an all-or-nothing
  // candidate preview. Caller owns explicit approval and durable high-water
  // storage. A signature alone cannot establish latest chain state/finality.
  async function resolve(wires, {trustedRoot, stream, anchor}) {
    if (!hex(trustedRoot,64) || !name(stream) || !anchor ||
        anchor.root !== trustedRoot || anchor.stream !== stream ||
        !Number.isSafeInteger(anchor.sequence) || anchor.sequence < 0 ||
        !hex(anchor.digest,64) || (anchor.sequence === 0) !== (anchor.digest === ZERO))
      fail("Invalid local anchor");
    if (!Array.isArray(wires) || wires.length > MAX_RECORDS) fail("Invalid batch");
    let sequence = anchor.sequence, previous = anchor.digest;
    const candidates = [];
    for (const wire of [...wires]) candidates.push(await verify(wire, trustedRoot, stream));
    candidates.sort((a,b)=>a.record[3]-b.record[3]);
    const events = [];
    for (const candidate of candidates) {
      const [, , , seq, prev, kind, payload] = candidate.record;
      if (seq <= sequence) fail("Replay or conflicting sequence");
      if (seq !== sequence + 1 || prev !== previous) fail("Missing or conflicting predecessor");
      sequence = seq; previous = candidate.digest;
      events.push({sequence, digest: previous, kind, payload: [...payload]});
    }
    return {status:"preview-only", events,
      candidateAnchor:{root:trustedRoot, stream, sequence, digest:previous}};
  }
  const api = Object.freeze({DOMAIN, ZERO, signingBytes, identity, verify, resolve});
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MogwaiLedgerConfigRecords = api;
})(globalThis);
