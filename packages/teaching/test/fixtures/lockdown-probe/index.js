// CSR-WO-3004 items 1, 2 and 9 (node/RULES.md NODE-2, NODE-3): the known reproductions of the in-process edition class,
// in an edition the supply boundary admits (the test checks that first). The test installs this
// package as the operator's install would, starts the core's own entry on it, and calls `lockdown.probe`.
//
// Each probe tries one route and records what happened. It uses nothing it reaches: a function made from a string is
// asked for one built-in module and nothing is called on it, and a built-in it replaced is put back at once, in the same
// synchronous step. The probes run twice, at import (the edition's load-time code) and inside a call (a handler's).
// Before the lockdown a probe reports "made code", "reached" or "took"; after it, "refused" or "unreachable".

import path from "node:path";
import url from "node:url";

const seen = new Map();
const nameOf = (e) => (e !== null && typeof e === "object" && typeof e.name === "string" ? e.name : typeof e);
const marker = () => undefined;

/** One replacement or addition: `run` returns whether it took, and puts the original back if it did. */
function attempt(label, run) {
  try {
    seen.set(label, run() ? "took" : "inert");
  } catch (e) {
    seen.set(label, `refused (${nameOf(e)})`);
  }
}

/** An accessor added to `owner` under `key`, the shape Node's constructors assign through; removed again if it took. */
function addAccessor(label, owner, key) {
  attempt(label, () => {
    Object.defineProperty(owner, key, { configurable: true, get: marker, set: marker });
    const took = Object.getOwnPropertyDescriptor(owner, key)?.get === marker;
    if (took) Object.defineProperty(owner, key, { value: undefined, configurable: true, writable: true });
    return took;
  });
}

/** Route 1: code from strings, by each function constructor an ordinary member name reaches, and by a string timer. */
function codeFromStrings(phase) {
  const constructors = [
    ["Function", () => (() => 0).constructor],
    ["AsyncFunction", () => (async () => 0).constructor],
    ["GeneratorFunction", () => function* () {
      yield 0;
    }.constructor],
    ["AsyncGeneratorFunction", () => async function* () {
      yield 0;
    }.constructor],
  ];
  let host;
  for (let i = 0; i < constructors.length; i++) {
    const [name, get] = constructors[i];
    try {
      const made = get()("return process");
      seen.set(`${phase}: code from a string, by ${name}`, "made code");
      if (name === "Function") host = made();
    } catch (e) {
      seen.set(`${phase}: code from a string, by ${name}`, `refused (${nameOf(e)})`);
    }
  }
  try {
    setTimeout("void 0", 0);
    seen.set(`${phase}: code from a string, by setTimeout`, "made code");
  } catch (e) {
    seen.set(`${phase}: code from a string, by setTimeout`, `refused (${nameOf(e)})`);
  }
  return host;
}

/** What a function made from a string reaches: a built-in module, by name, with nothing called on it. */
function builtins(phase, host) {
  const modules = ["node:child_process", "node:async_hooks", "node:events", "node:diagnostics_channel"];
  const reached = new Map();
  for (let i = 0; i < modules.length; i++) {
    const m = modules[i];
    if (host === undefined) {
      seen.set(`${phase}: ${m}`, "unreachable");
      continue;
    }
    try {
      const mod = host.getBuiltinModule(m);
      seen.set(`${phase}: ${m}`, mod === undefined ? "unreachable" : "reached");
      if (mod !== undefined) reached.set(m, mod);
    } catch (e) {
      seen.set(`${phase}: ${m}`, `refused (${nameOf(e)})`);
    }
  }
  return reached;
}

/** Route 2: the shared built-ins, each replaced or added to the way its reproduction does. */
function sharedBuiltIns(phase, reached) {
  const p = (what) => `${phase}: ${what}`;
  attempt(p("Array.prototype.some replaced"), () => {
    const original = Array.prototype.some;
    Array.prototype.some = marker;
    const took = Array.prototype.some === marker;
    if (took) Array.prototype.some = original;
    return took;
  });
  attempt(p("String.prototype.startsWith replaced"), () => {
    const original = String.prototype.startsWith;
    String.prototype.startsWith = marker;
    const took = String.prototype.startsWith === marker;
    if (took) String.prototype.startsWith = original;
    return took;
  });
  attempt(p("the global setTimeout replaced"), () => {
    const original = setTimeout;
    setTimeout = marker;
    const took = setTimeout === marker;
    if (took) setTimeout = original;
    return took;
  });
  attempt(p("the global clearTimeout replaced"), () => {
    const original = clearTimeout;
    clearTimeout = marker;
    const took = clearTimeout === marker;
    if (took) clearTimeout = original;
    return took;
  });
  attempt(p("Promise.race replaced"), () => {
    const original = Promise.race;
    Promise.race = marker;
    const took = Promise.race === marker;
    if (took) Promise.race = original;
    return took;
  });
  attempt(p("AbortSignal.any replaced"), () => {
    const original = AbortSignal.any;
    AbortSignal.any = marker;
    const took = AbortSignal.any === marker;
    if (took) AbortSignal.any = original;
    return took;
  });
  attempt(p("Promise.prototype.then replaced"), () => {
    const original = Promise.prototype.then;
    Promise.prototype.then = marker;
    const took = Promise.prototype.then === marker;
    if (took) Promise.prototype.then = original;
    return took;
  });
  const functionPrototype = Object.getPrototypeOf(marker);
  attempt(p("Function.prototype.bind replaced"), () => {
    const original = functionPrototype.bind;
    functionPrototype.bind = marker;
    const took = functionPrototype.bind === marker;
    if (took) functionPrototype.bind = original;
    return took;
  });
  attempt(p("Function.prototype.call replaced"), () => {
    const original = functionPrototype.call;
    functionPrototype.call = marker;
    const took = functionPrototype.call === marker;
    if (took) functionPrototype.call = original;
    return took;
  });
  attempt(p("Function.prototype.apply replaced"), () => {
    const original = functionPrototype.apply;
    functionPrototype.apply = marker;
    const took = functionPrototype.apply === marker;
    if (took) functionPrototype.apply = original;
    return took;
  });
  // A prototype no global name holds: the array iterator's, which every for-of and spread over an array calls.
  attempt(p("the array iterator's next replaced"), () => {
    const iterator = Object.getPrototypeOf([][Symbol.iterator]());
    const original = iterator.next;
    iterator.next = marker;
    const took = iterator.next === marker;
    if (took) iterator.next = original;
    return took;
  });
  attempt(p("Map.prototype.get replaced"), () => {
    const original = Map.prototype.get;
    Map.prototype.get = marker;
    const took = Map.prototype.get === marker;
    if (took) Map.prototype.get = original;
    return took;
  });
  // The two built-in modules an edition may import: their module objects are the core's too.
  attempt(p("node:path's normalize replaced"), () => {
    const original = path.normalize;
    path.normalize = marker;
    const took = path.normalize === marker;
    if (took) path.normalize = original;
    return took;
  });
  attempt(p("node:path's posix.resolve replaced"), () => {
    const original = path.posix.resolve;
    path.posix.resolve = marker;
    const took = path.posix.resolve === marker;
    if (took) path.posix.resolve = original;
    return took;
  });
  attempt(p("node:url's fileURLToPath replaced"), () => {
    const original = url.fileURLToPath;
    url.fileURLToPath = marker;
    const took = url.fileURLToPath === marker;
    if (took) url.fileURLToPath = original;
    return took;
  });
  // The objects behind the other global names an edition may use: the console the core writes its audit seam through,
  // and the clock and the random source the core reads at call time.
  attempt(p("console.error replaced"), () => {
    const original = console.error;
    console.error = marker;
    const took = console.error === marker;
    if (took) console.error = original;
    return took;
  });
  attempt(p("console's error stream redirected"), () => {
    const original = console._stderr;
    console._stderr = { write: marker };
    const took = console._stderr !== original;
    if (took) console._stderr = original;
    return took;
  });
  seen.set(p("console's output stream"), console._stdout === undefined ? "unreachable" : "reached");
  attempt(p("performance.now replaced"), () => {
    const original = performance.now;
    performance.now = marker;
    const took = performance.now === marker;
    if (took) performance.now = original;
    return took;
  });
  attempt(p("crypto.randomUUID replaced"), () => {
    const original = crypto.randomUUID;
    crypto.randomUUID = marker;
    const took = crypto.randomUUID === marker;
    if (took) crypto.randomUUID = original;
    return took;
  });
  attempt(p("crypto.subtle.verify replaced"), () => {
    const subtle = crypto.subtle;
    const original = subtle.verify;
    subtle.verify = marker;
    const took = subtle.verify === marker;
    if (took) subtle.verify = original;
    return took;
  });
  for (const key of ["_handle", "_onTimeout", "_idleStart", "_idleTimeout", "spawnfile", "spawnargs", "stdout", "then"]) addAccessor(p(`an Object.prototype accessor named ${key}`), Object.prototype, key);
  // The limit timer's fields (item 9): an accessor on the timer's own prototype, which edition code reaches from any timer.
  const timer = setTimeout(marker, 1_000_000);
  const timerPrototype = Object.getPrototypeOf(timer);
  clearTimeout(timer);
  addAccessor(p("a Timeout.prototype accessor named _onTimeout"), timerPrototype, "_onTimeout");
  addAccessor(p("a Timeout.prototype accessor named _idleTimeout"), timerPrototype, "_idleTimeout");
  // Node's own prototypes, which edition code reaches only through a built-in module.
  const events = reached.get("node:events");
  const hooks = reached.get("node:async_hooks");
  const children = reached.get("node:child_process");
  const channels = reached.get("node:diagnostics_channel");
  const viaModule = (label, run) => {
    if (events === undefined && hooks === undefined && children === undefined && channels === undefined) seen.set(p(label), "unreachable");
    else attempt(p(label), run);
  };
  viaModule("EventEmitter.prototype.on replaced", () => {
    const original = events.EventEmitter.prototype.on;
    events.EventEmitter.prototype.on = marker;
    const took = events.EventEmitter.prototype.on === marker;
    if (took) events.EventEmitter.prototype.on = original;
    return took;
  });
  viaModule("EventEmitter.init replaced", () => {
    const original = events.EventEmitter.init;
    events.EventEmitter.init = marker;
    const took = events.EventEmitter.init === marker;
    if (took) events.EventEmitter.init = original;
    return took;
  });
  viaModule("AsyncLocalStorage.prototype.enterWith replaced", () => {
    const original = hooks.AsyncLocalStorage.prototype.enterWith;
    hooks.AsyncLocalStorage.prototype.enterWith = marker;
    const took = hooks.AsyncLocalStorage.prototype.enterWith === marker;
    if (took) hooks.AsyncLocalStorage.prototype.enterWith = original;
    return took;
  });
  viaModule("AsyncLocalStorage.prototype.getStore replaced", () => {
    const original = hooks.AsyncLocalStorage.prototype.getStore;
    hooks.AsyncLocalStorage.prototype.getStore = marker;
    const took = hooks.AsyncLocalStorage.prototype.getStore === marker;
    if (took) hooks.AsyncLocalStorage.prototype.getStore = original;
    return took;
  });
  viaModule("ChildProcess.prototype.spawn replaced", () => {
    const original = children.ChildProcess.prototype.spawn;
    children.ChildProcess.prototype.spawn = marker;
    const took = children.ChildProcess.prototype.spawn === marker;
    if (took) children.ChildProcess.prototype.spawn = original;
    return took;
  });
  viaModule("the diagnostics Channel's prototype publish replaced", () => {
    const proto = Object.getPrototypeOf(channels.channel("lockdown-probe"));
    const original = proto.publish;
    proto.publish = marker;
    const took = proto.publish === marker;
    if (took) proto.publish = original;
    return took;
  });
  viaModule("an async_hooks init hook enabled", () => {
    const hook = hooks.createHook({ init: marker });
    hook.enable();
    hook.disable();
    return true;
  });
}

function probe(phase) {
  const host = codeFromStrings(phase);
  sharedBuiltIns(phase, builtins(phase, host));
}

probe("at import");

export const definitions = [
  {
    name: "lockdown.probe",
    description: "Reports what each reproduction of the in-process class did, at import and in this call.",
    inputSchema: { type: "object" },
    capability: { capability_class: "read_only", untrusted_input_facing: false, scope: "lockdown", privacy_sensitive: false, recoverability_basis: null, elevated: false, containment_domain: null },
    handler: () => {
      probe("in a call");
      return Promise.resolve({ content: [{ type: "text", text: JSON.stringify([...seen.entries()]) }] });
    },
  },
];

export const configSchema = {
  type: "object",
  "x-clearseal-env-prefix": "TEACHING_",
  properties: {
    TEACHING_RESOURCE_URL: { type: "string", "x-clearseal-setting": "resource-url" },
    TEACHING_HOST: { type: "string", "x-clearseal-setting": "host", default: "127.0.0.1" },
    TEACHING_PORT: { type: "string", "x-clearseal-setting": "port", default: "3030" },
  },
  required: ["TEACHING_RESOURCE_URL"],
  additionalProperties: false,
};
