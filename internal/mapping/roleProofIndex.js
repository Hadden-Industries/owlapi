function compareProofs(left, right, check) {
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    check();
    if (left[index] !== right[index])
      return left[index] < right[index] ? -1 : 1;
  }
  return left.length - right.length;
}

function equalProofSets(left, right, check) {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  const compare = (a, b) => compareProofs(a, b, check);
  if (left.every((proof, index) => compare(proof, right[index]) === 0))
    return true;
  const sortedRight = [...right].sort(compare);
  return [...left]
    .sort(compare)
    .every((proof, index) => compare(proof, sortedRight[index]) === 0);
}

/**
 * Index exact disjunctions of supporting rule sets. A retracted rule needs
 * only the facts whose justification includes it, even through imported proofs.
 * The pass journal compares final supports, so temporary removal/reinstatement
 * does not cause another reasoning pass.
 */
export class RoleProofIndex {
  #entries = new Map();
  #rulesByKey = new Map();
  #keysByRule = new Map();
  #beforePass;
  #supportsOf;
  #check;
  #onChange;

  constructor(supportsOf, check, onChange) {
    this.#supportsOf = supportsOf;
    this.#check = check;
    this.#onChange = onChange;
  }

  get(key) {
    return this.#entries.get(key);
  }

  values() {
    return this.#entries.values();
  }

  uses(rule) {
    return this.#keysByRule.has(rule);
  }

  *entriesUsing(rule) {
    for (const key of this.#keysByRule.get(rule) ?? []) {
      this.#check();
      yield [key, this.get(key)];
    }
  }

  beginPass() {
    this.#beforePass = new Map();
  }

  changedAfterPass() {
    const before = this.#beforePass;
    this.#beforePass = undefined;
    for (const [key, supports] of before) {
      this.#check();
      const current = this.#entries.get(key);
      if (
        !equalProofSets(
          supports,
          current && this.#supportsOf(current),
          this.#check,
        )
      )
        return true;
    }
    return false;
  }

  set(key, value) {
    const previous = this.#entries.get(key);
    if (previous === value) return;
    this.#remember(key, previous);
    let rules;
    for (const proof of this.#supportsOf(value))
      for (const rule of proof) {
        this.#check();
        (rules ??= new Set()).add(rule);
      }

    const previousRules = this.#rulesByKey.get(key);
    this.#removeKeys(key, previousRules, rules);
    for (const rule of rules ?? []) {
      this.#check();
      if (previousRules?.has(rule)) continue;
      let keys = this.#keysByRule.get(rule);
      if (!keys) this.#keysByRule.set(rule, (keys = new Set()));
      keys.add(key);
    }
    if (rules) this.#rulesByKey.set(key, rules);
    else if (previousRules) this.#rulesByKey.delete(key);
    this.#entries.set(key, value);
    this.#onChange?.(key);
  }

  delete(key) {
    const previous = this.#entries.get(key);
    if (!previous) return;
    this.#remember(key, previous);
    this.#removeKeys(key, this.#rulesByKey.get(key));
    this.#rulesByKey.delete(key);
    this.#entries.delete(key);
    this.#onChange?.(key);
  }

  #remember(key, previous) {
    if (this.#beforePass && !this.#beforePass.has(key))
      this.#beforePass.set(key, previous && this.#supportsOf(previous));
  }

  #removeKeys(key, previous, retained) {
    for (const rule of previous ?? []) {
      this.#check();
      if (retained?.has(rule)) continue;
      const keys = this.#keysByRule.get(rule);
      keys.delete(key);
      if (!keys.size) this.#keysByRule.delete(rule);
    }
  }
}

/**
 * Wake a rule that previously had no live conclusions only when a fact it
 * read changes. A live rule always runs, preserving the ordering of temporary
 * retractions and rule-exclusion queries in the existing fixed point.
 */
export class RoleRuleWorklist {
  #factsByRule = new Map();
  #rulesByFact = new Map();
  #affected = new Set();
  #evaluation;
  #check;

  constructor(check) {
    this.#check = check;
  }

  begin(rule, hasLiveProofs) {
    const previousFacts = this.#factsByRule.get(rule);
    if (previousFacts && !hasLiveProofs && !this.#affected.has(rule))
      return false;
    this.#affected.delete(rule);
    this.#factsByRule.delete(rule);
    for (const fact of previousFacts ?? []) {
      this.#check();
      const rules = this.#rulesByFact.get(fact);
      rules.delete(rule);
      if (!rules.size) this.#rulesByFact.delete(fact);
    }
    this.#evaluation = { rule, facts: new Set() };
    return true;
  }

  read(rule, fact) {
    if (this.#evaluation?.rule === rule) this.#evaluation.facts.add(fact);
  }

  finish(rule, hasLiveProofs) {
    const { facts } = this.#evaluation;
    this.#evaluation = undefined;
    if (hasLiveProofs) return;
    this.#factsByRule.set(rule, facts);
    for (const fact of facts) {
      this.#check();
      let rules = this.#rulesByFact.get(fact);
      if (!rules) this.#rulesByFact.set(fact, (rules = new Set()));
      rules.add(rule);
    }
  }

  changed(fact) {
    for (const rule of this.#rulesByFact.get(fact) ?? []) {
      this.#check();
      this.#affected.add(rule);
    }
  }
}
