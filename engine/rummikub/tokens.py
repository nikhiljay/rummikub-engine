"""Signed, expiring simulation snapshots; no instance-local storage required.

Snapshots are authentic, not encrypted. This spectator simulator has no hidden
information security requirement. Replaying a snapshot intentionally forks play.
"""

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from dataclasses import asdict

from .game import State

_local_key = secrets.token_bytes(32)


def key():
    configured = os.environ.get("GAME_STATE_SECRET")
    if configured:
        return configured.encode()
    if os.environ.get("VERCEL"):
        raise RuntimeError("GAME_STATE_SECRET is required on Vercel")
    return _local_key


def encode(id, record):
    state, revision, action = record
    payload = json.dumps(
        dict(
            id=id,
            state=asdict(state),
            revision=revision,
            action=action,
            expires=int(time.time()) + 86400,
        ),
        separators=(",", ":"),
    ).encode()
    body = base64.urlsafe_b64encode(payload).decode()
    return body + "." + hmac.new(key(), body.encode(), hashlib.sha256).hexdigest()


def decode(token, id):
    try:
        body, signature = token.rsplit(".", 1)
        expected = hmac.new(key(), body.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(signature, expected):
            raise ValueError()
        data = json.loads(base64.urlsafe_b64decode(body))
        if data["id"] != id or data["expires"] < time.time():
            raise ValueError()
        s = data["state"]
        state = State(
            tuple(tuple(r) for r in s["racks"]),
            tuple(s["pile"]),
            tuple(tuple(m) for m in s["table"]),
            tuple(s["opened"]),
            s["turn"],
            s["passes"],
        )
        return state, data["revision"], data["action"]
    except (ValueError, KeyError, TypeError):
        raise ValueError(
            "Game snapshot is invalid or expired. Start a new game."
        ) from None


def sign_evaluation(payload):
    data = dict(payload, kind="engine-evaluation-v1", expires=int(time.time()) + 86400)
    body = base64.urlsafe_b64encode(
        json.dumps(data, separators=(",", ":")).encode()
    ).decode()
    return body + "." + hmac.new(key(), body.encode(), hashlib.sha256).hexdigest()


def read_evaluation(token):
    try:
        body, signature = token.rsplit(".", 1)
        expected = hmac.new(key(), body.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(signature, expected):
            raise ValueError()
        data = json.loads(base64.urlsafe_b64decode(body))
        if data["kind"] != "engine-evaluation-v1" or data["expires"] < time.time():
            raise ValueError()
        return data
    except (ValueError, KeyError, TypeError):
        raise ValueError("Evaluation continuation is invalid or expired") from None
