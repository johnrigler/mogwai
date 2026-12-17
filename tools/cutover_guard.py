#!/usr/bin/env python3
"""Validate a coordinated cutover checkpoint; never execute operations."""
import argparse
import json
from pathlib import Path
import re
import sys

SHA = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"[0-9a-f]{64}")


def valid(pattern, value):
    return isinstance(value, str) and bool(pattern.fullmatch(value))


def verify(plan, evidence, target):
    """Return not-yet-proven predicates; evidence producers remain solution-owned."""
    errors = []
    pins = plan.get("sourceRevisions")
    if not isinstance(pins, dict) or not pins or not all(valid(SHA, v) for v in pins.values()):
        raise ValueError("missing full source revisions")
    if evidence.get("observedSourceRevisions") != pins:
        errors.append("source revisions differ from the reviewed plan")
    if not valid(DIGEST, plan.get("preservationDigest")) or evidence.get("verifiedPreservationDigest") != plan.get("preservationDigest"):
        errors.append("unpublished data preservation is not verified")
    if evidence.get("writersDrained") is not True:
        errors.append("writer pause and drain are not verified")
    prereq = ("readerWriterTests", "candidateCatalogIntegrity", "archiveByteChecks", "rollbackRehearsal")
    gates = evidence.get("proofs", {})
    if not isinstance(gates, dict):
        raise ValueError("invalid proof mapping")
    for key in prereq:
        if not valid(DIGEST, gates.get(key)):
            errors.append(key + " evidence missing")
    if target in ("resume", "post-publication"):
        deployments = plan.get("candidateRevisions")
        if (not isinstance(deployments, dict) or not deployments or
                not all(valid(SHA, v) for v in deployments.values()) or
                evidence.get("verifiedLiveRevisions") != deployments):
            errors.append("exact live candidate revisions are not verified")
        for key in ("deployedReaderChecks", "deployedWriterChecks", "liveIndexIntegrity"):
            if not valid(DIGEST, gates.get(key)):
                errors.append(key + " evidence missing")
    if target == "post-publication" and not valid(DIGEST, gates.get("resumedWriterChecks")):
        errors.append("writer resumption is not verified")
    return errors


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("plan", type=Path)
    p.add_argument("evidence", type=Path)
    p.add_argument("target", choices=("publish", "resume", "post-publication"))
    a = p.parse_args()
    try:
        errors = verify(json.loads(a.plan.read_text()), json.loads(a.evidence.read_text()), a.target)
    except (OSError, ValueError, TypeError, AttributeError):
        errors = ["invalid cutover input"]
    print(json.dumps({"ready": not errors, "target": a.target, "blockers": errors}, sort_keys=True))
    return 2 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
