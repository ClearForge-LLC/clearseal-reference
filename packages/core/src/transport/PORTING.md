# Resource templates: what a port must keep (CSR-WO-2009)

For anyone porting the core's resources and prompts to another runtime. The rules, each with its
proof, are in `RESOURCES.md` beside this file.

A resource template takes its arguments out of a URI, and a URI is attacker-chosen text. A port that
loosens any rule below opens a way in that `tools/call` does not have. None of them is configuration.

## The grammar: RFC 6570 level 1, and nothing else

- A template is literals and `{name}` expressions. A name is 1–64 of `A–Z a–z 0–9 _`.
- **Refused when the node is built:**
  - any operator: `+ # . / ; ? &`;
  - any modifier: `:n`, `*`;
  - a list: `{a,b}`;
  - an unclosed or stray brace;
  - a repeated variable;
  - two variables with no literal between them;
  - a variable the pins do not declare, or a declared one the template does not use.
- **Do not widen it to level 2–4.** Reserved and fragment expansion let a value carry `/` and `?`,
  which is the separator smuggling the fixed list exists to stop. A port that needs a richer grammar
  raises it as a new version of the canonical form, and does not add it beside the old one.

## Matching

1. A requested URI is matched against the pinned resources first, as an exact string.
2. Failing that, a URI whose path has a segment that is exactly `.` or `..` is refused. Empty variables
   beside literal dots (`{major}.{minor}.{patch}`) can compose one that no single variable holds, so
   the per-variable list alone is not enough.
3. Then it is matched against each pinned template by shape:
   - the literal parts must match exactly;
   - each variable takes the shortest span up to its next literal;
   - the URI must end where the template ends.
4. **Exactly one template may match.** Two that both match refuse the read. Never take the first,
   because then the order of definitions would decide which handler a caller reaches. Two templates
   with the same literal skeleton are refused when the node is built.

## Decoding: once, and in one spelling

Percent-decode each span once, as strict UTF-8. Then require that re-expanding the decoded value
(unreserved characters as they are, every other byte `%XX` in upper case) gives back the span. That
one check refuses all of these:
- a lower-case escape;
- an escaped unreserved character;
- a reserved character left raw;
- overlong UTF-8;
- anything outside ASCII.

Do not decode twice. Do not normalize Unicode.

## The fixed refusal list: not a pattern, not configurable

Whatever the variable's pinned pattern says, a decoded value is refused when it is empty, or contains
any of:
- `/` or `\`;
- a dot segment: the value is `.`, or contains `..`;
- `%`: after one decode, a `%` means the URI carried a double encoding;
- NUL or any control character (C0, DEL, C1);
- a format character (bidi overrides, zero-width marks), or U+2028 or U+2029.

**The empty value is the one that closes dot segments.** A non-empty value that is not `.` and holds no
`..` always contains a character that is not a dot. So no concatenation of values with literal dots,
through any separator (`/`, `:`, `-`), a query or a fragment, can form a `.` or `..` segment, provided
the template's own literals hold none (refused at build). A port that lets an empty value through
reopens `{major}.{minor}.{patch}` → `..`, and a check on the URI's path segments does not close it:
the handler composes from the values, not from the path.

The list runs on the decoded value, before the length and the pattern. A port keeps every entry. It
may add one, as a new rule with its own test, and must not remove one: an operator's pattern is
written for the values they expect, not for the values an attacker sends.

## Then the pinned bounds

- `max_length` is counted in code points.
- The pattern is anchored whole-value as `^(?:p)$`. Without the group, `a|b` becomes `^a|b$`, which
  matches any value ending in `b`.
- Compile the pattern once at build, with a ReDoS guard, and run it under a time limit.

## The answer, and what is logged

Every refusal is `-32602` `Resource not found`, the same as a URI that matches nothing, and is given
before any handler. Neither the answer nor the audit row carries the URI or a value from it: the row
names the template, the variable and which check refused. A handler gets the decoded variables as
its arguments object, with own members only (a variable named `__proto__` is a member), and still
runs inside its cage. A value that passes every check still cannot reach outside the pinned domain.

## Prompts

- Arguments are an object of strings. A key the prompt does not declare, or a missing `required`
  one, is refused, and each value is bounded in bytes.
- A refusal names the pinned key, never a value and never an undeclared key.
- `{{name}}` substitution is literal and one pass: a value is never scanned again.
