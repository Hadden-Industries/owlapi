import {
  OWLOntologyLoaderConfiguration,
  sameContextAcquisitionSettings,
} from "../../../model/owlOntologyLoaderConfiguration.js";
import { abortReason } from "../../loading/awaitAbortableOperation.js";

// The cache is private to a loader authority. Each key can retain one completed
// context and pending acquisitions only while their own subscribers exist.
const byAuthority = new WeakMap();

export function acquireCachedContext(
  authority,
  iri,
  options,
  policy,
  signal,
  acquire,
) {
  if (!policy.contextCacheLifetimeMilliseconds) return acquire(options, signal);
  let cache = byAuthority.get(authority);
  if (!cache) byAuthority.set(authority, (cache = new Map()));
  let slot = cache.get(iri.value);
  if (!slot) cache.set(iri.value, (slot = { pending: new Set() }));
  if (
    slot.value &&
    Date.now() - slot.completedAt < policy.contextCacheLifetimeMilliseconds
  )
    return slot.value;
  slot.value = undefined;

  // Separate incompatible in-flight transport restrictions. A completed
  // result still undergoes the current subscriber's grants and byte checks.
  let entry;
  for (const pending of slot.pending) {
    if (sameContextAcquisitionSettings(pending.config, options.config)) {
      entry = pending;
      break;
    }
  }
  const retire = (current) => {
    slot.pending.delete(current);
    if (slot.latest === current) slot.latest = undefined;
    if (!slot.pending.size && !slot.value && cache.get(iri.value) === slot)
      cache.delete(iri.value);
  };
  if (!entry) {
    const controller = new AbortController();
    entry = { config: options.config, controller, subscribers: new Set() };
    slot.pending.add(entry);
    slot.latest = entry;
    // Preserve customized configuration behavior. Distinct subclass instances
    // never coalesce; native configurations can safely substitute a work signal.
    const config =
      Object.getPrototypeOf(options.config) ===
      OWLOntologyLoaderConfiguration.prototype
        ? options.config.with({ signal: controller.signal })
        : options.config;
    const transport = Object.freeze({
      ...options,
      config,
      signal: controller.signal,
    });
    const finish = (success, value) => {
      if (!slot.pending.has(entry)) return;
      if (success && slot.latest === entry) {
        slot.value = value;
        slot.completedAt = Date.now();
      }
      retire(entry);
      for (const subscriber of entry.subscribers) subscriber(success, value);
      entry.subscribers.clear();
    };
    Promise.resolve()
      .then(() => acquire(transport, controller.signal))
      .then(
        (value) => finish(true, value),
        (error) => finish(false, error),
      );
  }
  return new Promise((resolve, reject) => {
    function complete(success, value) {
      signal.removeEventListener("abort", abandon);
      if (success) resolve(value);
      else reject(value);
    }
    function abandon() {
      entry.subscribers.delete(complete);
      if (!entry.subscribers.size) {
        retire(entry);
        entry.controller.abort(
          abortReason(signal, "JSON-LD context acquisition aborted"),
        );
      }
      reject(signal.reason);
    }
    entry.subscribers.add(complete);
    if (signal.aborted) abandon();
    else signal.addEventListener("abort", abandon, { once: true });
  });
}
