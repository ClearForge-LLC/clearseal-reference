"""Regenerates packages/core/test/vectors/canonical-v3.json from the oracle.

This is the only writer of that file (N3): every expected result in it is computed here by
canonical_oracle.py, the Python implementation. CI runs this script and fails on any difference
from the committed file, so the file and the oracle cannot drift apart unnoticed.

The inputs and notes below are the vectors of docs/canonical-form.md, rule by rule. canonical-v1.json
and canonical-v2.json are the frozen version-1 and version-2 baselines and are never written here.

Usage: python generate.py   (writes the file next to the repository's vectors directory)
"""

import json
import os
import sys

sys.dont_write_bytecode = True  # no __pycache__ beside a committed file
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import canonical_oracle as oracle  # noqa: E402

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), os.pardir, "vectors", "canonical-v3.json")

ECHO = {
    "name": "echo",
    "description": "Returns its text.",
    "input_schema": {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"], "additionalProperties": False},
    "capability_class": "read_only",
    "untrusted_input_facing": False,
    "scope": "echo",
    "privacy_sensitive": False,
    "recoverability_basis": None,
    "elevated": False,
    "containment_domain": None,
}
NOTE = {
    "name": "note.append",
    "description": "Appends one line to the operator's notes.\nNever rewrites earlier lines.",
    "input_schema": {"type": "object", "properties": {"line": {"type": "string", "maxLength": 500}}, "required": ["line"], "additionalProperties": False},
    "capability_class": "owned_state",
    "untrusted_input_facing": True,
    "scope": "notes",
    "privacy_sensitive": True,
    "recoverability_basis": "append-only",
    "elevated": False,
    "containment_domain": ["notes-file"],
}


TAG = {
    "capability_class": "read_only",
    "untrusted_input_facing": False,
    "scope": "static",
    "privacy_sensitive": False,
    "recoverability_basis": None,
    "elevated": False,
    "containment_domain": None,
}
RES_TEXT = {"uri": "test://static-text", "name": "static-text", "description": "A fixed text.  \n", "mime_type": "text/plain", **TAG}
RES_BIN = {"uri": "test://static-binary", "name": "static-binary", "description": "A fixed image.", "mime_type": "image/png", **TAG}
TPL = {
    "uri_template": "test://template/{id}/data",
    "name": "template-data",
    "description": "Data by id.",
    "mime_type": "application/json",
    "variables": {"id": {"pattern": "[0-9]{1,9}", "max_length": 9}},
    **TAG,
}
PROMPT = {
    "name": "prompt-with-arguments",
    "description": "A prompt with two arguments.",
    "arguments": [
        {"name": "arg2", "description": "Second", "required": True},
        {"name": "arg1", "description": "First", "required": False},
    ],
    **TAG,
}


def manifest(tools=(), resources=(), resource_templates=(), prompts=(), version=3):
    return {"canonical_form_version": version, "tools": list(tools), "resources": list(resources), "resource_templates": list(resource_templates), "prompts": list(prompts)}


def with_(tool, **changes):
    t = dict(tool)
    t.update(changes)
    return t


def without(tool, field):
    return {k: v for k, v in tool.items() if k != field}


V = []


def json_case(id, rule, text, note):
    V.append({"id": id, "rule": rule, "kind": "json", "input_json_text": text, "note": note})


def case(id, rule, kind, value, note):
    V.append({"id": id, "rule": rule, "kind": kind, "input": value, "note": note})


# A1
json_case("A1-1", "A1", ' { "b" : [3, 1, 2], "a" : { "d" : 1, "c" : 2 } } ', "Insignificant whitespace removed; keys sorted at every level; array order kept.")
json_case("A1-2", "A1", '{"\\ufb01":1,"\\ud83d\\ude00":2}', "Keys sort by UTF-16 code units: U+1F600 (D83D DE00) sorts before U+FB01. Code-point order, the fleet Python's, puts U+FB01 first.")
json_case("A1-3", "A1", '{"9":1,"10":2,"a":3,"B":4}', 'Keys are strings, sorted as strings: "10" before "9", upper case before lower.')
json_case("A1-4", "A1", '["\\u0000\\b\\t\\n\\f\\r\\u001f\\"\\\\\\/\\u007f\\u2028\\u00e9"]', "String escapes: the five short forms, \\u00XX in lower-case hex for other controls, quote and backslash escaped; solidus, U+007F, U+2028 and non-ASCII emitted raw as UTF-8.")
json_case("A1-5", "A1", '{"a":1,"a":2}', "A duplicate key is refused: JCS requires I-JSON, which has none.")
json_case("A1-6", "A1", "[true,false,null,{},[]]", "Literals and empty containers are emitted as given.")
json_case("A1-7", "A1", "[" * 512 + "]" * 512, "512 arrays nested: the deepest accepted input.")
json_case("A1-8", "A1", "[" * 513 + "]" * 513, "513 arrays nested: refused. Objects and arrays count together.")
# A2
json_case("A2-1", "A2", "1.0", '1.0 is the number one: "1".')
json_case("A2-2", "A2", "1e21", "Refused: magnitude over 2^53-1 (every such double is integral, so this is the prior's integer bound). JCS's positive-exponent form is therefore unreachable.")
json_case("A2-3", "A2", "1e-7", 'Below 1e-6 the ECMAScript form uses an exponent: "1e-7".')
json_case("A2-4", "A2", "0.30000000000000004", "0.1+0.2: the shortest round-trip digits, never rounded for display.")
json_case("A2-5", "A2", "0.000001", "At 1e-6 the ECMAScript form is still positional.")
json_case("A2-6", "A2", '{"multipleOf":0.01}', "A schema number of the kind the rule exists for.")
json_case("A2-7", "A2", "9007199254740991", "2^53-1, the largest accepted magnitude.")
json_case("A2-8", "A2", "9007199254740992", "2^53: refused.")
json_case("A2-9", "A2", "-0", 'Negative zero is refused (JCS would print it as "0"; two inputs, one hash).')
json_case("A2-10", "A2", "-0.0", "Negative zero written as a fraction: refused too.")
json_case("A2-11", "A2", "1E2", 'Exponent input, integral value: "100".')
json_case("A2-12", "A2", "12.50", 'Trailing zeros are not significant: "12.5".')
for i, special in enumerate(["NaN", "Infinity", "-Infinity"]):
    V.append({"id": "A2-%d" % (13 + i), "rule": "A2", "kind": "json-special", "input_special": special, "note": "Not a JSON value; a native value that reaches the canonicalizer is refused."})
json_case("A2-16", "A2", "9007199254740991.4", "A literal is first rounded to the nearest double: this one is 2^53-1, accepted.")
json_case("A2-17", "A2", "-1e-400", "Rounded to the nearest double this is negative zero: refused.")
# A3
json_case("A3-1", "A3", '"\\u00e9"', "Composed e-acute (NFC).")
json_case("A3-2", "A3", '"e\\u0301"', "Decomposed e-acute (NFD): different bytes and a different hash from A3-1. No normalization.")
json_case("A3-3", "A3", '"\\ufeffabc"', "A string that begins with U+FEFF is refused, not stripped.")
json_case("A3-4", "A3", '"a\\ufeffb"', "U+FEFF inside a string is preserved (bytes as given).")
json_case("A3-5", "A3", '"\\ud800"', "A lone surrogate is refused.")
json_case("A3-6", "A3", '{"\\udc00":1}', "A lone surrogate in a key is refused.")
json_case("A3-7", "A3", '"\\ud83d\\ude00"', "A well-formed surrogate pair is one code point, emitted as 4 bytes of UTF-8.")
# A4
case("A4-1", "A4", "description", "Reads a file. ", "M5: a trailing U+00A0 is preserved.")
case("A4-2", "A4", "description", "line one\r\nline two\rline three", "CRLF and a lone CR become LF.")
case("A4-3", "A4", "description", "a \t\f\u000b\nb", "Trailing space, tab, form feed and vertical tab are stripped per line.")
case("A4-4", "A4", "description", "\n\n  \nText\n\n\nMore\n\n", "Leading and trailing newlines stripped (after the per-line strip); internal blank lines kept.")
case("A4-5", "A4", "description", "one two ", "U+2028 is neither a line break nor strippable here: preserved.")
case("A4-6", "A4", "description", "  indented　", "Leading spaces and a trailing U+3000 are preserved.")
case("A4-7", "A4", "description", "\n\n\n", "Only newlines: the empty string.")
case("A4-8", "A4", "tool", with_(ECHO, description="Echo.  ", input_schema={"type": "object", "properties": {"text": {"type": "string", "description": "Text.  "}}}), "Only the top-level description is normalized: its trailing spaces go; the schema's inner description keeps them.")
case("A4-9", "A4", "tool", with_(ECHO, description="\n\ufeffabc"), "The leading-U+FEFF rule applies to the description as given and after normalization: once the LF is removed, it begins with U+FEFF, so it is refused.")
# A5
for id, name, note in [
    ("A5-1", "echo", "Accepted."),
    ("A5-2", "Echo", "Upper case refused."),
    ("A5-3", "note.append_v2-x", "Dot, underscore and hyphen allowed after the first character."),
    ("A5-4", "_hidden", "Must begin with a lower-case letter or digit."),
    ("A5-5", "z" * 64, "64 characters: accepted."),
    ("A5-6", "z" * 65, "65 characters: refused."),
    ("A5-7", "écho", "Non-ASCII refused."),
    ("A5-8", "echo\n", "A trailing newline is refused: the pattern must match the whole string (an end anchor that also matches before a final newline is the trap)."),
]:
    case(id, "A5", "name", name, note)
case("A5-9", "A5", "tool", with_(ECHO, capability_class="admin"), "capability_class, the other identifier (A5), outside the four rungs is refused.")
# A6
case("A6-1", "A6", "tool", ECHO, "The ten-field object, keys in JCS order; sha256 is tool_hash.")
case("A6-2", "A6", "tool", with_(ECHO, title="Echo"), "A field outside the ten is refused, not dropped.")
case("A6-3", "A6", "tool", with_(ECHO, elevated="false"), "A boolean field given a string is refused: no truthiness coercion.")
case("A6-5", "A6", "tool", with_(ECHO, elevated=True, untrusted_input_facing=True, privacy_sensitive=True, capability_class="state_change", containment_domain=["echo-sink"]), "Every boolean true and a containment domain: each field's value reaches the bytes.")
# A7
case("A7-1", "A7", "set", ["b", "a", "b", "B"], "Deduplicated, sorted by UTF-16 code units, case preserved.")
case("A7-2", "A7", "set", [], "The empty set: contained to nothing. Distinct from null.")
case("A7-3", "A7", "set", None, "null: no containment claimed.")
case("A7-4", "A7", "set", ["ﬁ", "\U0001F600"], "UTF-16 order, as A1-2.")
json_case("A7-5", "A7", '{"required":["b","a"],"enum":[2,1]}', "Arrays inside input_schema are not sets: order kept.")
# A8
json_case("A8-1", "A8", '{"type":"object"}', "Absent.")
json_case("A8-2", "A8", '{"type":"object","default":null}', "null.")
json_case("A8-3", "A8", '{"type":"object","default":{}}', "Empty object.")
json_case("A8-4", "A8", '{"type":"object","default":[]}', "Empty array. Four inputs, four hashes.")
case("A8-5", "A8", "tool", without(ECHO, "containment_domain"), "A top-level field that is absent is refused: all ten are always present, null where they do not apply.")
# A9, A10
case("A9-1", "A9", "tool", NOTE, "The second tool; sha256 is its tool_hash.")
case("A9-2", "A9", "manifest", manifest([NOTE, ECHO]), "Two tools given out of order: entries sorted by name; the other three arrays empty and present; sha256 is manifest_hash.")
case("A9-3", "A9", "manifest", manifest([ECHO, with_(NOTE, name="echo")]), "Two tools with one name: refused.")
case("A9-4", "A9", "manifest", manifest([ECHO], [RES_TEXT, RES_BIN], [TPL], [PROMPT]), "All four arrays filled, resources given out of order: each sorted by its identity (uri for resources); sha256 is manifest_hash.")
case("A9-5", "A9", "manifest", manifest(resources=[RES_TEXT, with_(RES_BIN, uri="test://static-text")]), "Two resources with one uri: refused.")
case("A9-6", "A9", "manifest", {k: v for k, v in manifest([ECHO]).items() if k != "prompts"}, "The prompts array absent: refused. An empty kind is [], never omitted.")
case("A9-7", "A9", "manifest", manifest(prompts=[PROMPT, with_(PROMPT, description="Another.")]), "Two prompts with one name: refused.")
case("A9-8", "A9", "manifest", with_(manifest(), extra=[]), "A member besides the version and the four arrays: refused.")
case("A10-1", "A10", "manifest", {"canonical_form_version": 1, "tools": [ECHO]}, "Version 1 is refused: its manifest pins only tools.")
case("A10-2", "A10", "manifest", manifest([ECHO]), "The version is inside the manifest hash.")
case("A10-3", "A10", "manifest", manifest([ECHO], version=2), "Version 2 is refused: its svc: entries were judged by another grammar (A14), so it is re-pinned, never verified under version 3's rules.")
# A11
case("A11-1", "A11", "resource", RES_TEXT, "A resource: eleven fields; the description is normalized (A4); sha256 is resource_hash.")
case("A11-2", "A11", "resource", with_(RES_TEXT, title="Static"), "A field outside the eleven is refused, not dropped.")
case("A11-3", "A11", "resource", without(RES_TEXT, "mime_type"), "A resource always declares its media type: a missing one is refused.")
case("A11-4", "A11", "resource", with_(RES_TEXT, uri="static-text"), "A uri with no scheme is refused.")
case("A11-5", "A11", "resource", with_(RES_TEXT, uri="test://item/{id}"), "A uri holding a variable is a template, not a resource: refused.")
case("A11-6", "A11", "resource", with_(RES_TEXT, uri="test://static text"), "A uri with a space is refused.")
case("A11-7", "A11", "resource", with_(RES_TEXT, mime_type="Text/Plain"), "Upper case in a media type is refused, never lower-cased.")
case("A11-8", "A11", "resource", with_(RES_TEXT, mime_type="text/plain; charset=utf-8"), "A media type with parameters is refused.")
case("A11-9", "A11", "resource", with_(RES_TEXT, name="Static"), "A resource name follows A5: upper case refused.")
case("A11-10", "A11", "resource", RES_BIN, "A second resource, a binary one; sha256 is its resource_hash.")
# A12
case("A12-1", "A12", "resource_template", TPL, "A template: twelve fields and one variable; sha256 is template_hash.")
case("A12-2", "A12", "resource_template", with_(TPL, variables={"id": {"pattern": "[0-9]{1,9}", "max_length": 9, "flags": "i"}}), "A variable with a third member is refused.")
case("A12-3", "A12", "resource_template", with_(TPL, variables={"id": {"pattern": "[0-9]{1,9}", "max_length": 0}}), "max_length 0 is below the range: refused.")
case("A12-4", "A12", "resource_template", with_(TPL, variables={"id": {"pattern": "[0-9]{1,9}", "max_length": True}}), "A boolean is not a number: refused.")
case("A12-5", "A12", "resource_template", with_(TPL, variables={"id": {"pattern": "[0-9]{1,9}", "max_length": 2049}}), "max_length 2049 is above the range: refused.")
case("A12-6", "A12", "resource_template", with_(TPL, variables={"id": {"pattern": "[0-9]{1,9}", "max_length": 1.5}}), "A fraction is not an integer: refused.")
case("A12-7", "A12", "resource_template", with_(TPL, variables={"a-b": {"pattern": "[0-9]{1,9}", "max_length": 9}}), "A variable name outside [A-Za-z0-9_] is refused.")
case("A12-8", "A12", "resource_template", with_(TPL, variables={"id": {"pattern": "", "max_length": 9}}), "An empty pattern is refused.")
case("A12-9", "A12", "resource_template", with_(TPL, uri_template="test://template/{id}/da ta"), "A template string with a space is refused.")
case("A12-10", "A12", "resource_template", with_(TPL, uri_template="test://template/{id}/{page}", variables={"page": {"max_length": 4, "pattern": "[0-9]{1,4}"}, "id": {"max_length": 9, "pattern": "[0-9]{1,9}"}}), "Two variables, their members given in reverse order: A1 orders them, so it is canonical.")
case("A12-11", "A12", "resource_template", with_(TPL, uri_template="test://template/{__proto__}", variables={"__proto__": {"pattern": "[0-9]{1,9}", "max_length": 9}}), "A variable named __proto__ is an ordinary name: kept in the bytes like any other (an implementation that assigns members can lose it).")
# A13
case("A13-1", "A13", "prompt", PROMPT, "A prompt: arguments are a set, sorted by name; sha256 is prompt_hash.")
case("A13-2", "A13", "prompt", with_(PROMPT, arguments=[{"name": "arg1", "description": "First", "required": True}, {"name": "arg1", "description": "Again", "required": False}]), "Two arguments with one name are refused, not merged.")
case("A13-3", "A13", "prompt", with_(PROMPT, arguments=[{"name": "arg1", "description": "First", "required": False, "default": "x"}]), "An argument with a fourth member is refused.")
case("A13-4", "A13", "prompt", with_(PROMPT, arguments=[{"name": "arg1", "description": "First", "required": "true"}]), "required given as the string true is refused: no truthiness coercion.")
case("A13-5", "A13", "prompt", with_(PROMPT, arguments=None), "arguments null is refused: a prompt with none has [].")
case("A13-6", "A13", "prompt", with_(PROMPT, arguments=[{"name": "arg-1", "description": "First", "required": False}]), "An argument name outside [A-Za-z0-9_] is refused.")
case("A13-7", "A13", "prompt", with_(PROMPT, arguments=[]), "A prompt with no arguments: [], accepted.")
case("A13-8", "A13", "prompt", with_(PROMPT, arguments=[{"name": "__proto__", "description": "An ordinary name", "required": True}]), "An argument named __proto__ is an ordinary name: kept in the bytes like any other.")
# A14 (version 3)
SVC_TYPES = ["service", "socket", "device", "mount", "automount", "swap", "target", "path", "timer", "slice", "scope"]
case("A14-1", "A14", "domain", ["svc:cron.service"], "A plain unit name with its type suffix.")
case("A14-2", "A14", "domain", ["svc:Foo\\x2dbar:baz_q.service"], "Upper case, a backslash escape, a colon and an underscore: systemd's unit-name characters, kept as given.")
case("A14-3", "A14", "domain", ["svc:unit@inst_1.service"], "An instance of a template unit.")
case("A14-4", "A14", "domain", ["svc:a@b@c_d.service"], "An instance holding a second @: systemd takes it verbatim (measured: its Id is the name given).")
case("A14-5", "A14", "domain", ["svc:" + "a" * 247 + ".service"], "255 characters: the longest unit name systemd takes (measured on systemd 259).")
case("A14-6", "A14", "domain", ["svc:" + "a" * 248 + ".service"], "256 characters: refused; systemd rewrites the name rather than take it.")
case("A14-7", "A14", "domain", ["svc:-x.service"], "A name beginning with - is refused, whatever systemd accepts: it is never spelled as an option.")
case("A14-8", "A14", "domain", ["svc:--help.service"], "The same, spelled as a long option.")
case("A14-9", "A14", "domain", ["svc:foo@.service"], "A bare template is refused: it names no unit the binding can operate on (systemctl show refuses it).")
case("A14-10", "A14", "domain", ["svc:mail-queue"], "A version-2 name with no type suffix is refused: systemd would add .service to it.")
case("A14-11", "A14", "domain", ["svc:x.bogus"], "An unknown type suffix is refused: systemd would add .service to it.")
case("A14-12", "A14", "domain", ["svc:x*.service"], "A glob character is refused: systemctl and journalctl would read the name as a pattern.")
case("A14-13", "A14", "domain", ["svc:x y.service"], "A space is refused.")
case("A14-14", "A14", "domain", ["svc:"], "An empty name is refused.")
case("A14-15", "A14", "domain", ["svc:@x.service"], "An empty prefix before @ is refused.")
case("A14-16", "A14", "domain", ["svc:x.service\n"], "A trailing newline is refused: the name is matched whole.")
case("A14-17", "A14", "domain", ["svc:f\u00f6\u00f6.service"], "A character outside ASCII is refused.")
case("A14-18", "A14", "domain", ["svc:x/y.service"], "A slash is refused: a name, never a path.")
case("A14-19", "A14", "domain", ["svc:x." + t for t in SVC_TYPES], "The eleven unit-type suffixes in one set: refused, since only .service is an svc: entry (A14-26 to A14-35 refuse the other ten one by one).")
case("A14-20", "A14", "domain", ["svc:x.service", "notes-file", "fs:/srv/notes", "host:status.example.invalid:443"], "Only svc: entries are judged here; the others are judged at registration, as in version 2.")
case("A14-21", "A14", "domain", ["svc:X.service", "svc:x.service"], "Case is kept, so these are two entries.")
case("A14-22", "A14", "domain", ["svc:.x.service"], "A prefix may begin with a dot (systemd takes it verbatim).")
case("A14-23", "A14", "tool", with_(ECHO, capability_class="state_change", containment_domain=["svc:fixture-queue.service"]), "A tool pinning one unit; sha256 is its tool_hash.")
case("A14-24", "A14", "tool", with_(ECHO, containment_domain=["svc:fixture-queue"]), "The same tool with a version-2 name: refused.")
case("A14-25", "A14", "resource", with_(RES_TEXT, containment_domain=["svc:-x.service"]), "A resource's domain is judged by the same rule.")
# The R1 ruling (within G3): an svc: entry is exactly one .service unit. Each other type is refused: a slice's journal
# is every member unit's, and restarting a target, slice or socket acts on other units.
for n, t in enumerate([t for t in SVC_TYPES if t != "service"], start=26):
    case(f"A14-{n}", "A14", "domain", [f"svc:x.{t}"], f"A .{t} unit is refused: an svc: entry names exactly one service.")


def build():
    vectors = []
    for v in V:
        entry = {k: v[k] for k in ("id", "rule", "kind") if k in v}
        for k in ("input_json_text", "input_special", "input"):
            if k in v:
                entry[k] = v[k]
        result = oracle.answer(v)
        if result["ok"]:
            entry["expect"] = "canonical"
            entry["canonical_hex"] = result["hex"]
            entry["sha256"] = result["sha256"]
        else:
            entry["expect"] = "refuse"
        entry["note"] = v["note"]
        vectors.append(entry)
    return {
        "canonical_form_version": oracle.CANONICAL_FORM_VERSION,
        "specification": "docs/canonical-form.md",
        "status": "Version 3, 2026-12-17 (CSR-WO-3003, the gate's G3: A14 judges svc: entries by systemd's unit-name set, a .service unit only by the R1 ruling; A10 refuses version 2). Version 2, 2026-12-03 (CSR-WO-2009: resources, resource templates and prompts added; A9 and A10 rewritten). Version 1 was ratified 2026-09-26 (CSR-WO-1000 stage A). canonical-v1.json and canonical-v2.json are frozen baselines and are never regenerated. This file is written only by the Python oracle's generator (packages/core/test/oracle/); CI regenerates it and fails on any difference. The TypeScript canonicalizer is checked against it, never the reverse.",
        "format": {
            "canonical_hex": "the canonical bytes as lower-case hex",
            "sha256": "SHA-256 of the canonical bytes as lower-case hex",
            "expect": "canonical: the input canonicalizes to canonical_hex; refuse: a conforming implementation refuses the input and produces no bytes",
            "kinds": {
                "json": "input_json_text is JSON text; parse it (duplicate keys and negative zero must be detectable at parse time), then canonicalize the value (A1-A3)",
                "json-special": "input_special names a native number with no JSON form (NaN, Infinity, -Infinity) handed to the canonicalizer as a value",
                "description": "input is a description string; the canonical bytes are the UTF-8 of the normalized string (A4), not a JSON string",
                "name": "input is a tool name; the canonical bytes are its UTF-8 when accepted (A5)",
                "set": "input is a set-valued field's value; the canonical bytes are the JCS of the canonical array or null (A7)",
                "domain": "input is a containment_domain; the canonical bytes are the JCS of the canonical array or null, once every svc: entry passes A14 (A7, A14)",
                "tool": "input is a tool's ten fields; the canonical bytes are the JCS of the canonical tool object, and sha256 is tool_hash (A6, A9)",
                "resource": "input is a resource's eleven fields; the canonical bytes are the JCS of the canonical resource object, and sha256 is resource_hash (A11)",
                "resource_template": "input is a resource template's twelve fields; the canonical bytes are the JCS of the canonical template object, and sha256 is template_hash (A12)",
                "prompt": "input is a prompt's ten fields; the canonical bytes are the JCS of the canonical prompt object, and sha256 is prompt_hash (A13)",
                "manifest": "input is {canonical_form_version, tools, resources, resource_templates, prompts}, each array holding full definitions; the canonical bytes are the JCS of the manifest hash object, and sha256 is manifest_hash (A9, A10)",
            },
        },
        "vectors": vectors,
    }


if __name__ == "__main__":
    text = json.dumps(build(), ensure_ascii=True, indent=2) + "\n"
    with open(OUT, "w", encoding="ascii", newline="\n") as f:
        f.write(text)
    print("wrote packages/core/test/vectors/canonical-v3.json: %d vectors" % len(V))
