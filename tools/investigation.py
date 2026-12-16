#!/usr/bin/env python3
"""Local bounded task frontier for Mogwai jobs. Handlers are supplied by callers."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import tempfile


def _key(value):
    if not isinstance(value, str) or not value or len(value) > 512:
        raise ValueError("task keys must be nonempty strings up to 512 characters")
    return value


def _save(path, state):
    fd, name = tempfile.mkstemp(dir=path.parent, prefix=".frontier.")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            json.dump(state, out, ensure_ascii=True, allow_nan=False)
            out.write("\n")
            out.flush()
            os.fsync(out.fileno())
        os.replace(name, path)
        parent = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(parent)
        finally:
            os.close(parent)
    finally:
        Path(name).unlink(missing_ok=True)


def _read(path):
    state = json.loads(path.read_text(encoding="utf-8"))
    if state.get("schema") != "mogwai-investigation-v1":
        raise ValueError("unknown investigation state schema")
    return state


def _summary(state, include_records=True):
    coverage = {
        "expanded": len(state["records"]), "pending": len(state["pending"]),
        "nodeBoundHit": state["nodeBoundHit"], "depthBoundHit": state["depthBoundHit"],
        **state["limits"],
    }
    status = "pending" if coverage["pending"] else (
        "bounded" if state["nodeBoundHit"] or state["depthBoundHit"] else "exhausted")
    summary = {"status": status, "coverage": coverage}
    if include_records:
        summary["records"] = state["records"]
    return summary


def run(path, seeds, expand, max_depth=2, max_nodes=500, max_steps=None):
    """Record one task at a time; retry interrupted expansion with same key.

    Children are string keys (depth+1) or (key, depth) pairs where depth is
    current depth or current depth+1. Same-depth continuations support paging.
    Handler side effects must be idempotent: a crash can replay the head task.
    """
    if max_depth < 0 or max_nodes < 1 or (max_steps is not None and max_steps < 0):
        raise ValueError("invalid investigation limits")
    seeds = list(dict.fromkeys(_key(key) for key in seeds))
    if not seeds or len(seeds) > max_nodes:
        raise ValueError("seed count outside node bound")
    path = Path(path)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    limits = {"maxDepth": max_depth, "maxNodes": max_nodes}
    lock = os.open(str(path) + ".lock", os.O_CREAT | os.O_RDWR, 0o600)
    with os.fdopen(lock, "rb") as locked:
        fcntl.flock(locked, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if path.exists():
            state = _read(path)
            if state["seeds"] != seeds or state["limits"] != limits:
                raise ValueError("resume requires original seeds and bounds")
        else:
            state = {"schema": "mogwai-investigation-v1", "seeds": seeds,
                     "limits": limits, "pending": [[key, 0] for key in seeds],
                     "records": [], "nodeBoundHit": False, "depthBoundHit": False}
            _save(path, state)
        visited = {row["key"] for row in state["records"]}
        todo = {key: depth for key, depth in state["pending"]}
        steps = 0
        while todo and (max_steps is None or steps < max_steps):
            # Breadth-first also gives a discovered shorter path priority over
            # a pending deeper one (including same-depth continuations).
            key = min(todo, key=todo.__getitem__)
            depth = todo.pop(key)
            observation, children = expand(key, depth)
            visited.add(key)
            for child in children:
                child, child_depth = (child, depth + 1) if isinstance(child, str) else child
                child = _key(child)
                if type(child_depth) is not int or child_depth not in (depth, depth + 1):
                    raise ValueError("invalid child task depth")
                if child in visited:
                    continue
                if child in todo:
                    todo[child] = min(todo[child], child_depth)
                elif child_depth > max_depth:
                    state["depthBoundHit"] = True
                elif len(visited) + len(todo) >= max_nodes:
                    state["nodeBoundHit"] = True
                else:
                    todo[child] = child_depth
            state["pending"] = [[key, depth] for key, depth in todo.items()]
            state["records"].append({"key": key, "depth": depth, "observation": observation})
            _save(path, state)
            steps += 1
        return _summary(state)


def inspect(path):
    """Read a consistent checkpoint even while a worker is expanding a task."""
    return _summary(_read(Path(path)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("state", type=Path)
    parser.add_argument("action", choices=("stat", "tail", "coverage", "search"))
    parser.add_argument("query", nargs="?")
    args = parser.parse_args()
    if (args.action == "search") != (args.query is not None) and not (
            args.action == "tail" and args.query is not None):
        parser.error("a literal query is required for search; tail accepts an optional count")
    if not args.state.is_file():
        parser.exit(1, "No investigation checkpoint yet.\n")
    state = _read(args.state)
    summary = _summary(state, include_records=False)
    if args.action == "coverage":
        output = summary["coverage"]
    elif args.action == "stat":
        output = summary
    elif args.action == "tail":
        try:
            count = int(args.query) if args.query is not None else 10
        except ValueError:
            parser.error("tail count must be an integer")
        if not 1 <= count <= 100:
            parser.error("tail count must be from 1 to 100")
        output = state["records"][-count:]
    else:
        output = [row for row in state["records"]
                  if args.query.casefold() in json.dumps(row, ensure_ascii=False).casefold()]
    print(json.dumps(output, ensure_ascii=True, indent=2))


if __name__ == "__main__":
    main()
