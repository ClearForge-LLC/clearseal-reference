"""The canonical form, version 3: an independent implementation in a second language.

Written from docs/canonical-form.md (version 3, 2026-12-17; version 2, 2026-12-03), rule by rule, and
never translated from the TypeScript canonicalizer. It is the oracle: generate.py uses it to write
packages/core/test/vectors/canonical-v3.json, and the TypeScript is checked against that file
and against this module (by subprocess, in the property tests). It never works the other way
round. The standard library only; Python 3.8 or later.

Usage:
    python canonical_oracle.py serve   JSON lines on stdin, one result per line on stdout.

Request: {"kind": ..., "input": ...} or {"kind": "json", "input_json_text": ...} or
{"kind": "json-special", "input_special": "NaN" | "Infinity" | "-Infinity"}.
Reply: {"ok": true, "hex": ..., "sha256": ...} or {"ok": false, "rule": ...}.
"""

import hashlib
import json
import math
import re
import sys
from decimal import Decimal

CANONICAL_FORM_VERSION = 3
MAX_MAGNITUDE = 2**53 - 1
# A1: an input nested deeper than 512 objects and arrays, counted together, is refused, whether it
# arrives as text or as a value. Serialization recurses a few frames per level, so the
# interpreter's recursion limit is raised far enough that the rule, not the interpreter, decides.
MAX_NESTING = 512
sys.setrecursionlimit(max(sys.getrecursionlimit(), 10 * MAX_NESTING))

PINNED_FIELDS = (
    "name", "description", "input_schema", "capability_class", "untrusted_input_facing",
    "scope", "privacy_sensitive", "recoverability_basis", "elevated", "containment_domain",
)
CAPABILITY_CLASSES = ("read_only", "owned_state", "state_change", "arbitrary_exec")
NAME = re.compile(r"[a-z0-9][a-z0-9._-]{0,63}")
TAG_FIELDS = (
    "capability_class", "untrusted_input_facing", "scope", "privacy_sensitive",
    "recoverability_basis", "elevated", "containment_domain",
)
RESOURCE_FIELDS = ("uri", "name", "description", "mime_type") + TAG_FIELDS
TEMPLATE_FIELDS = ("uri_template", "name", "description", "mime_type", "variables") + TAG_FIELDS
PROMPT_FIELDS = ("name", "description", "arguments") + TAG_FIELDS
# A11: the URI is a lower-case scheme, a colon, then 1 to 2048 printable ASCII characters except { and }.
RESOURCE_URI = re.compile(r"[a-z][a-z0-9+.-]{0,31}:[!-z|~]{1,2048}")
# A12: the template string is the same with { and } allowed.
URI_TEMPLATE = re.compile(r"[a-z][a-z0-9+.-]{0,31}:[!-~]{1,2048}")
# A11: a lower-case type and subtype, no parameters.
MEDIA_TYPE = re.compile(r"[a-z0-9][a-z0-9!#$&^_.+-]{0,63}/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}")
# A14 (version 3): the unit name of an svc: entry, systemd's unit-name set less the bare template, never
# beginning with "-": a prefix, an optional @instance, and one of the eleven unit-type suffixes; at most
# 255 characters, the longest systemd takes verbatim.
UNIT_NAME = re.compile(r"(?!-)[A-Za-z0-9:_.\\-]+(?:@[A-Za-z0-9:_.\\@-]+)?\.(?:service|socket|device|mount|automount|swap|target|path|timer|slice|scope)")
UNIT_NAME_MAX = 255
# A12 variable names and A13 argument names.
IDENTIFIER = re.compile(r"[A-Za-z0-9_]{1,64}")


class Refused(Exception):
    def __init__(self, rule, message):
        super().__init__(rule + ": " + message)
        self.rule = rule


# A3: code points as given; no unpaired surrogate; no leading U+FEFF.
def check_string(s):
    if s[:1] == "﻿":
        raise Refused("A3", "a string begins with U+FEFF")
    for ch in s:
        if 0xD800 <= ord(ch) <= 0xDFFF:
            raise Refused("A3", "a lone surrogate")


# A1, RFC 8785's serialization of strings.
def serialize_string(s):
    check_string(s)
    short = {'"': '\\"', "\\": "\\\\", "\b": "\\b", "\t": "\\t", "\n": "\\n", "\f": "\\f", "\r": "\\r"}
    out = []
    for ch in s:
        if ch in short:
            out.append(short[ch])
        elif ord(ch) < 0x20:
            out.append("\\u%04x" % ord(ch))
        else:
            out.append(ch)
    return '"' + "".join(out) + '"'


# A2: ECMAScript Number::toString (RFC 8785's serialization of numbers), with the refusals.
def serialize_number(x):
    if isinstance(x, int):
        if abs(x) > MAX_MAGNITUDE:
            raise Refused("A2", "a magnitude over 2^53 - 1")
        return str(x)
    if math.isnan(x) or math.isinf(x):
        raise Refused("A2", "NaN or an infinity")
    if x == 0:
        if math.copysign(1.0, x) < 0:
            raise Refused("A2", "negative zero")
        return "0"
    if abs(x) > MAX_MAGNITUDE:
        raise Refused("A2", "a magnitude over 2^53 - 1")
    # The shortest decimal digits that round-trip (repr's guarantee), then ECMAScript's layout:
    # with k digits and the decimal point n places from the left of them, the value is
    # 0.d1..dk × 10^n.
    sign, digits, exponent = Decimal(repr(abs(x))).as_tuple()
    ds = "".join(str(d) for d in digits)
    n = len(ds) + exponent
    ds = ds.rstrip("0") or "0"
    k = len(ds)
    if k <= n <= 21:
        text = ds + "0" * (n - k)
    elif 0 < n <= 21:
        text = ds[:n] + "." + ds[n:]
    elif -6 < n <= 0:
        text = "0." + "0" * (-n) + ds
    else:
        e = n - 1
        text = ds[0] + ("." + ds[1:] if k > 1 else "") + "e" + ("+" if e >= 0 else "-") + str(abs(e))
    return ("-" if x < 0 else "") + text


def _utf16_key(s):
    return s.encode("utf-16-be")


# A1: RFC 8785. Members sorted by their names as UTF-16 code units, arrays in order, no whitespace.
def serialize(v, depth=0):
    if isinstance(v, (list, dict)) and depth >= MAX_NESTING:
        raise Refused("A1", "nested deeper than 512")
    if v is None:
        return "null"
    if v is True:
        return "true"
    if v is False:
        return "false"
    if isinstance(v, (int, float)):
        return serialize_number(v)
    if isinstance(v, str):
        return serialize_string(v)
    if isinstance(v, list):
        return "[" + ",".join(serialize(x, depth + 1) for x in v) + "]"
    if isinstance(v, dict):
        for name in v:
            if not isinstance(name, str):
                raise Refused("A1", "a member name that is not a string")
            check_string(name)
        names = sorted(v, key=_utf16_key)
        return "{" + ",".join(serialize_string(n) + ":" + serialize(v[n], depth + 1) for n in names) + "}"
    raise Refused("A1", "not a JSON value")


def canonical_bytes(v):
    return serialize(v).encode("utf-8")


def _depth(v):
    deepest, stack = 0, [(v, 0)]
    while stack:
        node, d = stack.pop()
        if isinstance(node, (list, dict)):
            deepest = max(deepest, d + 1)
            stack.extend((c, d + 1) for c in (node.values() if isinstance(node, dict) else node))
    return deepest


# The JSON text parser for vector inputs: duplicate keys refused (A1); negative zero kept so that
# A2 refuses it; NaN and Infinity are not JSON; numbers out of the double range refused (A2).
def parse_json_text(text):
    def members(pairs):
        obj = {}
        for k, v in pairs:
            if k in obj:
                raise Refused("A1", "a duplicate key")
            obj[k] = v
        return obj

    def integer(s):
        if s.lstrip("-").strip("0") == "" and s.startswith("-"):
            return -0.0
        return int(s)

    def fraction(s):
        f = float(s)
        if math.isinf(f):
            raise Refused("A2", "a number out of range")
        return f

    def constant(s):
        raise Refused("A1", "not JSON text (" + s + ")")

    try:
        value = json.loads(text, object_pairs_hook=members, parse_int=integer, parse_float=fraction, parse_constant=constant)
    except RecursionError:
        raise Refused("A1", "nested deeper than the parser allows")
    except ValueError as err:
        if isinstance(err, Refused):
            raise
        raise Refused("A1", "not JSON text")
    if _depth(value) > MAX_NESTING:
        raise Refused("A1", "nested deeper than the parser allows")
    return value


# A4: the top-level description only.
def normalize_description(d):
    check_string(d)
    text = d.replace("\r\n", "\n").replace("\r", "\n")
    text = "\n".join(line.rstrip(" \t\f\v") for line in text.split("\n"))
    return text.strip("\n")


# A5: the whole name must match.
def check_name(n):
    if not isinstance(n, str) or NAME.fullmatch(n) is None:
        raise Refused("A5", "a tool name outside the pattern")
    return n


# A7: distinct strings in UTF-16 order, or null.
def canonical_set(v):
    if v is None:
        return None
    if not isinstance(v, list) or not all(isinstance(x, str) for x in v):
        raise Refused("A7", "a set must be an array of strings or null")
    for x in v:
        check_string(x)
    return sorted(set(v), key=_utf16_key)


# A14: a containment_domain is a set (A7) whose svc: entries each name one unit by A14's grammar.
def canonical_domain(v):
    members = canonical_set(v)
    for m in members or []:
        if m.startswith("svc:"):
            unit = m[4:]
            if len(unit) > UNIT_NAME_MAX or UNIT_NAME.fullmatch(unit) is None:
                raise Refused("A14", "an svc: entry outside the unit-name grammar")
    return members


def _boolean(t, field):
    if not isinstance(t[field], bool):
        raise Refused("A6", field + " must be true or false")
    return t[field]


# A6, A8: the ten fields, all present, nothing else.
def canonical_tool_object(t):
    if not isinstance(t, dict):
        raise Refused("A6", "a tool must be an object")
    for field in PINNED_FIELDS:
        if field not in t:
            raise Refused("A8", "the field " + field + " is missing")
    for field in t:
        if field not in PINNED_FIELDS:
            raise Refused("A6", "the field " + field + " is not one of the ten")
    if not isinstance(t["description"], str):
        raise Refused("A6", "description must be a string")
    if not isinstance(t["input_schema"], dict):
        raise Refused("A6", "input_schema must be an object")
    check_tag_types(t)
    return {
        "name": check_name(t["name"]),
        "description": normalize_description(t["description"]),
        "input_schema": t["input_schema"],
        **canonical_tag(t),
    }


# A5, A6: the types of the tag fields that are not booleans or the set.
def check_tag_types(t):
    if t["capability_class"] not in CAPABILITY_CLASSES or not isinstance(t["capability_class"], str):
        raise Refused("A5", "capability_class outside the four rungs")
    if not isinstance(t["scope"], str):
        raise Refused("A6", "scope must be a string")
    basis = t["recoverability_basis"]
    if basis is not None and not isinstance(basis, str):
        raise Refused("A6", "recoverability_basis must be a string or null")


# A6, A7: the seven capability-tag fields, as a tool, a resource, a template and a prompt carry them.
def canonical_tag(t):
    return {
        "capability_class": t["capability_class"],
        "untrusted_input_facing": _boolean(t, "untrusted_input_facing"),
        "scope": t["scope"],
        "privacy_sensitive": _boolean(t, "privacy_sensitive"),
        "recoverability_basis": t["recoverability_basis"],
        "elevated": _boolean(t, "elevated"),
        "containment_domain": canonical_domain(t["containment_domain"]),
    }


# A6, A8: exactly these fields, all present.
def check_field_set(t, fields, rule, what):
    if not isinstance(t, dict):
        raise Refused(rule, what + " must be an object")
    for field in fields:
        if field not in t:
            raise Refused("A8", "the field " + field + " is missing")
    for field in t:
        if field not in fields:
            raise Refused("A6", "the field " + field + " is not one of the " + what + "'s")


def _whole(pattern, value, rule, what):
    if not isinstance(value, str):
        raise Refused(rule, what + " must be a string")
    check_string(value)
    if pattern.fullmatch(value) is None:
        raise Refused(rule, what + " outside its pattern")
    return value


def _check_description_and_tag(t):
    if not isinstance(t["description"], str):
        raise Refused("A6", "description must be a string")
    check_tag_types(t)


# A11
def canonical_resource_object(r):
    check_field_set(r, RESOURCE_FIELDS, "A11", "resource")
    _check_description_and_tag(r)
    return {
        "uri": _whole(RESOURCE_URI, r["uri"], "A11", "uri"),
        "name": check_name(r["name"]),
        "description": normalize_description(r["description"]),
        "mime_type": _whole(MEDIA_TYPE, r["mime_type"], "A11", "mime_type"),
        **canonical_tag(r),
    }


# A12
def canonical_template_object(t):
    check_field_set(t, TEMPLATE_FIELDS, "A12", "resource template")
    _check_description_and_tag(t)
    variables = t["variables"]
    if not isinstance(variables, dict):
        raise Refused("A12", "variables must be an object")
    out = {}
    for name, spec in variables.items():
        _whole(IDENTIFIER, name, "A12", "a variable name")
        if not isinstance(spec, dict) or set(spec) != {"pattern", "max_length"}:
            raise Refused("A12", "a variable is an object with exactly pattern and max_length")
        pattern, max_length = spec["pattern"], spec["max_length"]
        if not isinstance(pattern, str):
            raise Refused("A12", "pattern must be a string")
        check_string(pattern)
        if not 1 <= len(pattern) <= 512:
            raise Refused("A12", "pattern must be 1 to 512 characters")
        if isinstance(max_length, bool) or not isinstance(max_length, (int, float)):
            raise Refused("A12", "max_length must be a number")
        if isinstance(max_length, float) and not (math.isfinite(max_length) and max_length == int(max_length)):
            raise Refused("A12", "max_length must be an integer")
        if not 1 <= max_length <= 2048:
            raise Refused("A12", "max_length must be 1 to 2048")
        out[name] = {"pattern": pattern, "max_length": int(max_length)}
    return {
        "uri_template": _whole(URI_TEMPLATE, t["uri_template"], "A12", "uri_template"),
        "name": check_name(t["name"]),
        "description": normalize_description(t["description"]),
        "mime_type": _whole(MEDIA_TYPE, t["mime_type"], "A12", "mime_type"),
        "variables": out,
        **canonical_tag(t),
    }


# A13: arguments are a set by name; a duplicate name is refused, not merged.
def canonical_prompt_object(p):
    check_field_set(p, PROMPT_FIELDS, "A13", "prompt")
    _check_description_and_tag(p)
    arguments = p["arguments"]
    if not isinstance(arguments, list):
        raise Refused("A13", "arguments must be an array")
    out = []
    for a in arguments:
        if not isinstance(a, dict) or set(a) != {"name", "description", "required"}:
            raise Refused("A13", "an argument is an object with exactly name, description and required")
        if not isinstance(a["description"], str):
            raise Refused("A13", "an argument's description must be a string")
        check_string(a["description"])
        if not isinstance(a["required"], bool):
            raise Refused("A13", "required must be true or false")
        out.append({"name": _whole(IDENTIFIER, a["name"], "A13", "an argument name"), "description": a["description"], "required": a["required"]})
    out.sort(key=lambda a: _utf16_key(a["name"]))
    for a, b in zip(out, out[1:]):
        if a["name"] == b["name"]:
            raise Refused("A13", "two arguments with one name")
    return {
        "name": check_name(p["name"]),
        "description": normalize_description(p["description"]),
        "arguments": out,
        **canonical_tag(p),
    }


def sha256(b):
    return hashlib.sha256(b).hexdigest()


def tool_hash(t):
    return sha256(canonical_bytes(canonical_tool_object(t)))


# A9: one array of definitions becomes entries {identity, hash} sorted by identity in UTF-16 code
# units; a duplicate identity is refused.
def _entries(m, key, canonical, identity, hash_name):
    if key not in m:
        raise Refused("A8", "the array " + key + " is missing")
    items = m[key]
    if not isinstance(items, list):
        raise Refused("A9", key + " must be an array")
    entries = []
    for item in items:
        obj = canonical(item)
        entries.append({identity: obj[identity], hash_name: sha256(canonical_bytes(obj))})
    entries.sort(key=lambda e: _utf16_key(e[identity]))
    for a, b in zip(entries, entries[1:]):
        if a[identity] == b[identity]:
            raise Refused("A9", "two entries of " + key + " with one " + identity)
    return entries


# A9, A10: {canonical_form_version, tools, resources, resource_templates, prompts}.
def canonical_manifest_bytes(m):
    version = m.get("canonical_form_version") if isinstance(m, dict) else None
    if isinstance(version, bool) or not isinstance(version, (int, float)) or version != CANONICAL_FORM_VERSION:
        raise Refused("A10", "a canonical_form_version this implementation does not implement")
    members = ("canonical_form_version", "tools", "resources", "resource_templates", "prompts")
    for key in m:
        if key not in members:
            raise Refused("A9", "the manifest has a member " + key + " outside the five")
    return canonical_bytes({
        "canonical_form_version": CANONICAL_FORM_VERSION,
        "tools": _entries(m, "tools", canonical_tool_object, "name", "tool_hash"),
        "resources": _entries(m, "resources", canonical_resource_object, "uri", "resource_hash"),
        "resource_templates": _entries(m, "resource_templates", canonical_template_object, "name", "template_hash"),
        "prompts": _entries(m, "prompts", canonical_prompt_object, "name", "prompt_hash"),
    })


SPECIAL = {"NaN": float("nan"), "Infinity": float("inf"), "-Infinity": float("-inf")}


def evaluate(request):
    """The canonical bytes for one request, or Refused."""
    kind = request["kind"]
    if kind == "json":
        return canonical_bytes(parse_json_text(request["input_json_text"]))
    if kind == "json-special":
        return canonical_bytes(SPECIAL[request["input_special"]])
    value = request["input"]
    if kind == "description":
        if not isinstance(value, str):
            raise Refused("A4", "a description must be a string")
        return normalize_description(value).encode("utf-8")
    if kind == "name":
        return check_name(value).encode("utf-8")
    if kind == "set":
        return canonical_bytes(canonical_set(value))
    if kind == "domain":
        return canonical_bytes(canonical_domain(value))
    if kind == "tool":
        return canonical_bytes(canonical_tool_object(value))
    if kind == "resource":
        return canonical_bytes(canonical_resource_object(value))
    if kind == "resource_template":
        return canonical_bytes(canonical_template_object(value))
    if kind == "prompt":
        return canonical_bytes(canonical_prompt_object(value))
    if kind == "manifest":
        return canonical_manifest_bytes(value)
    raise ValueError("unknown kind " + kind)


def answer(request):
    try:
        b = evaluate(request)
    except Refused as r:
        return {"ok": False, "rule": r.rule}
    return {"ok": True, "hex": b.hex(), "sha256": sha256(b)}


def serve():
    # Bytes in and out, so the platform's console encoding never touches the data.
    # Split on LF only: str.splitlines() would also split inside a string at U+2028 and others.
    for line in sys.stdin.buffer.read().decode("utf-8").split("\n"):
        if line.strip():
            sys.stdout.buffer.write((json.dumps(answer(json.loads(line)), ensure_ascii=True) + "\n").encode("ascii"))
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    if sys.argv[1:] != ["serve"]:
        sys.stderr.write("usage: canonical_oracle.py serve\n")
        sys.exit(2)
    serve()
