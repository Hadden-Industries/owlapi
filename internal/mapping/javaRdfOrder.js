// Only pending roots, their predicate maps and the enumerated IRI sets need
// this traversal index. The caller supplies canonical identities and signed
// JDK spreads. Native Map is the sole authority for key membership.
const maximumCapacity = 2 ** 30;
const unallocated = Object.freeze([]);
const noCheck = () => {};
const side = (node) => (node.parent.left === node ? "left" : "right");
const opposite = (direction) => (direction === "left" ? "right" : "left");
const slot = (spread, capacity) => {
  // eslint-disable-next-line no-bitwise -- JDK buckets select low spread bits.
  return spread & (capacity - 1);
};

// A sparse selection should not scan the whole allocated table. Sort at
// most 1024 indices at a time by partitioning the 30-bit bucket index.
function* selectedBucketOrder(indices, checkpoint, radix = 2 ** 20) {
  if (indices.length <= 1024) {
    yield* indices.sort((a, b) => a - b);
    return;
  }
  const groups = new Map();
  for (const index of indices) {
    if (checkpoint()) yield undefined;
    const digit = Math.floor(index / radix);
    let group = groups.get(digit);
    if (!group) groups.set(digit, (group = []));
    group.push(index % radix);
  }
  for (const digit of [...groups.keys()].sort((a, b) => a - b)) {
    for (const offset of selectedBucketOrder(
      groups.get(digit),
      checkpoint,
      radix / 1024,
    ))
      yield offset === undefined ? undefined : digit * radix + offset;
  }
}

// Both the JDK bucket tree and the optional index of its linked sequence
// balance the same way. Their nodes, insertion points and roots are separate.
class BalancedTree {
  root;

  #replace(before, after) {
    if (before.parent) before.parent[side(before)] = after;
    else this.root = after;
    if (after) after.parent = before.parent;
  }

  #promote(parent, which) {
    const child = parent[which];
    const inner = opposite(which);
    this.#replace(parent, child);
    parent[which] = child[inner];
    if (parent[which]) parent[which].parent = parent;
    child[inner] = parent;
    parent.parent = child;
  }

  attach(node, parent, branch) {
    node.parent = parent;
    node.left = node.right = undefined;
    node.red = true;
    if (parent) parent[branch] = node;
    else this.root = node;
    let current = node;
    while (current.parent?.red) {
      const up = current.parent,
        top = up.parent;
      const direction = side(up),
        other = opposite(direction);
      const aunt = top[other];
      if (aunt?.red) {
        up.red = aunt.red = false;
        top.red = true;
        current = top;
        continue;
      }
      if (up[direction] !== current) this.#promote(up, other);
      top[direction].red = false;
      top.red = true;
      this.#promote(top, direction);
      break;
    }
    this.root.red = false;
  }

  detach(node) {
    let displaced = node;
    if (node.left && node.right) {
      displaced = node.right;
      while (displaced.left) displaced = displaced.left;
    }
    const child = displaced.right ?? displaced.left;
    const lostBlack = !displaced.red;
    let parent = displaced.parent;
    this.#replace(displaced, child);
    if (displaced !== node) {
      if (parent === node) parent = displaced;
      this.#replace(node, displaced);
      displaced.red = node.red;
      displaced.left = node.left;
      displaced.right = node.right;
      displaced.left.parent = displaced;
      if (displaced.right) displaced.right.parent = displaced;
    }
    if (lostBlack) this.#repair(child, parent);
  }

  #repair(child, parent) {
    while (parent && !child?.red) {
      const inner = parent.left === child ? "left" : "right",
        outer = opposite(inner);
      let sibling = parent[outer];
      if (sibling?.red) {
        parent.red = true;
        sibling.red = false;
        this.#promote(parent, outer);
        sibling = parent[outer];
      }
      if (!sibling?.left?.red && !sibling?.right?.red) {
        if (sibling) sibling.red = true;
        child = parent;
        parent = child.parent;
        continue;
      }
      if (!sibling[outer]?.red) {
        sibling[inner].red = false;
        sibling.red = true;
        this.#promote(sibling, inner);
        sibling = parent[outer];
      }
      sibling.red = parent.red;
      parent.red = sibling[outer].red = false;
      this.#promote(parent, outer);
      return;
    }
    if (child) child.red = false;
  }
}

// In-order traversal here represents the linked sequence, never the spread
// or identity order. For adjacent entries, either the predecessor's right
// child or the successor's left child is free. Rotations preserve adjacency.
class EncounterIndex extends BalancedTree {
  #links = new Map();

  insert(entry, before, after) {
    const node = { entry };
    const previous = this.#links.get(before);
    if (previous && !previous.right) this.attach(node, previous, "right");
    else this.attach(node, this.#links.get(after), "left");
    this.#links.set(entry, node);
  }

  remove(entry) {
    this.detach(this.#links.get(entry));
    this.#links.delete(entry);
  }

  *selected(keys, checkpoint) {
    // Visit only the union of paths from selected entries to the root.
    const marked = new Set();
    for (const key of keys) {
      if (checkpoint()) yield undefined;
      let node = this.#links.get(key);
      while (node && !marked.has(node)) {
        if (checkpoint()) yield undefined;
        marked.add(node);
        node = node.parent;
      }
    }
    const stack = [];
    let node = this.root;
    while (stack.length || marked.has(node)) {
      while (marked.has(node)) {
        if (checkpoint()) yield undefined;
        stack.push(node);
        node = node.left;
      }
      node = stack.pop();
      if (checkpoint()) yield undefined;
      if (keys.has(node.entry)) yield node.entry.key;
      node = node.right;
    }
  }
}

// Only a crowded bucket acquires tree links. Its iteration is still a
// separate chain. Balancing decides which entry moves to the front, and the
// parent of a newly inserted entry decides where that entry is linked.
class CrowdedBucket extends BalancedTree {
  first;
  #index;

  static *build(first, compare, checkpoint) {
    const tree = new CrowdedBucket();
    tree.first = first;
    let previous;
    for (let node = first; node; node = node.next) {
      node.previous = previous;
      tree.#attach(node, compare);
      previous = node;
      if (checkpoint?.()) yield;
    }
    tree.#front();
    return tree;
  }

  *selected(keys, checkpoint) {
    // Publish only the complete index. A genuine split or demotion replaces
    // this bucket, releasing its index along with it.
    if (!this.#index) {
      const index = new EncounterIndex();
      for (let node = this.first; node; node = node.next) {
        if (checkpoint()) yield undefined;
        index.insert(node, node.previous);
      }
      this.#index = index;
    }
    yield* this.#index.selected(keys, checkpoint);
  }

  #front() {
    const root = this.root;
    if (root === this.first) return;
    this.#index?.remove(root);
    root.previous.next = root.next;
    if (root.next) root.next.previous = root.previous;
    root.next = this.first;
    this.first.previous = root;
    this.first = root;
    root.previous = undefined;
    this.#index?.insert(root, undefined, root.next);
  }

  #attach(node, compare) {
    let cursor = this.root,
      parent,
      branch;
    while (cursor) {
      parent = cursor;
      branch = compare(node, cursor);
      cursor = cursor[branch];
    }
    this.attach(node, parent, branch);
    return parent;
  }

  add(node, compare) {
    const parent = this.#attach(node, compare);
    node.previous = parent;
    node.next = parent.next;
    if (node.next) node.next.previous = node;
    parent.next = node;
    this.#index?.insert(node, parent, node.next);
    this.#front();
  }

  remove(node) {
    if (node.previous) node.previous.next = node.next;
    else this.first = node.next;
    if (node.next) node.next.previous = node.previous;
    // On removal the shape before rebalancing governs demotion. The
    // six-survivor rule belongs only to a split caused by table growth.
    if (!this.root.right || !this.root.left?.left) return plain(this.first);
    this.#index?.remove(node);
    this.detach(node);
    this.#front();
    return this;
  }
}

function plain(first) {
  for (let n = first; n; n = n.next)
    n.parent = n.previous = n.left = n.right = undefined;
  return first;
}

const head = (bucket) =>
  bucket instanceof CrowdedBucket ? bucket.first : bucket;

/** Document-local traversal for pending compute-if-absent maps and the
 * enumerated IRI sets. A header copy starts with its source's size and
 * receives entries in that set's traversal order. */
export class JavaRdfOrder {
  #members = new Map();
  #buckets = unallocated;
  #initial;
  #set;
  #check;
  #identityHash;
  #nextIdentity = 0;
  #identityDependent = false;
  #treeDirection;

  constructor({ set = false, check = noCheck, copySize, identityHash } = {}) {
    this.#set = set;
    this.#check = check;
    this.#identityHash = identityHash;
    this.#initial = set && copySize === undefined ? 1 : 16;
    if (copySize !== undefined) {
      if (!set || !Number.isSafeInteger(copySize) || copySize < 0)
        throw new RangeError("Invalid header copy size");
      while (this.#initial < maximumCapacity && this.#initial * 0.75 < copySize)
        this.#initial *= 2;
    }
  }

  get size() {
    return this.#members.size;
  }
  get capacity() {
    return this.#buckets.length;
  }
  get identityDependent() {
    return this.#identityDependent;
  }
  get(key) {
    return this.#members.get(key)?.value;
  }
  has(key) {
    return this.#members.has(key);
  }

  #rank(node) {
    return (node.identity ??= this.#identityHash
      ? this.#identityHash(node.key)
      : ++this.#nextIdentity);
  }

  // Equal full spreads in a tree can depend on JVM allocation history. A
  // deterministic private rank permits investigation, never parity credit.
  get #compare() {
    return (this.#treeDirection ??= (left, right) => {
      this.#check();
      if (left.spread !== right.spread)
        return left.spread < right.spread ? "left" : "right";
      this.#identityDependent = true;
      return this.#rank(left) <= this.#rank(right) ? "left" : "right";
    });
  }

  // Drive synchronous and cooperative growth through the same transitions.
  // Allocate an asynchronous continuation only on the first actual turn.
  #grow(execution) {
    if (!this.capacity) {
      this.#buckets = new Array(this.#initial);
      return;
    }
    if (this.capacity === maximumCapacity) return;
    const steps = this.#split();
    const turn = this.#advance(steps, execution);
    if (turn) return this.#resume(steps, execution, turn);
  }

  #advance(steps, execution) {
    while (!steps.next().done) {
      this.#check();
      const turn = execution?.cooperateBatch();
      if (turn) return turn;
    }
  }

  async #resume(steps, execution, turn) {
    try {
      do {
        await turn;
        execution.check();
        turn = this.#advance(steps, execution);
      } while (turn);
    } finally {
      steps.return();
    }
  }

  *#split() {
    const old = this.capacity;
    const capacity = old * 2;
    const expanded = new Array(capacity);
    let remaining = 512;
    // One shared stride covers empty slots, long chains and both halves of
    // a rebuilt tree. Crossing buckets never restarts the budget.
    const checkpoint = () => {
      if (--remaining) return false;
      remaining = 512;
      return true;
    };
    for (let i = 0; i < old; i++) {
      const bucket = this.#buckets[i];
      let node = head(bucket);
      if (!node?.next) {
        if (node) expanded[slot(node.spread, capacity)] = node;
        if (checkpoint()) yield;
        continue;
      }
      // Stable partition by the newly visible bit. A tree that remains
      // wholly on one side retains its existing root and structure.
      const halves = [{ count: 0 }, { count: 0 }];
      while (node) {
        const next = node.next;
        const half = halves[slot(node.spread, capacity) === i ? 0 : 1];
        if (half.tail) half.tail.next = node;
        else half.first = node;
        half.tail = node;
        node.next = undefined;
        half.count++;
        if (checkpoint()) yield;
        node = next;
      }
      for (const [which, part] of halves.entries()) {
        if (!part.count) continue;
        let value = part.first;
        if (bucket instanceof CrowdedBucket) {
          if (part.count <= 6) value = plain(value);
          else
            value = halves[1 - which].count
              ? yield* CrowdedBucket.build(value, this.#compare, checkpoint)
              : bucket;
        }
        expanded[i + which * old] = value;
      }
      if (checkpoint()) yield;
    }
    this.#buckets = expanded;
  }

  /** A pending map can grow before a hit. A set considers the load after
   * a new insertion only. The two forms also count collisions differently. */
  ensure(key, spread, createValue, execution) {
    this.#check();
    if (!this.capacity || (!this.#set && this.size > this.capacity * 0.75)) {
      const turn = this.#grow(execution);
      if (turn)
        return turn.then(() =>
          this.#admit(key, spread, createValue, execution),
        );
    }
    return this.#admit(key, spread, createValue, execution);
  }

  #admit(key, spread, createValue, execution) {
    const hit = this.#members.get(key);
    if (hit) return hit.value;
    const node = { key, spread, value: createValue(), next: undefined };
    const i = slot(spread, this.capacity);
    const bucket = this.#buckets[i];
    if (bucket instanceof CrowdedBucket) bucket.add(node, this.#compare);
    else if (!bucket) this.#buckets[i] = node;
    else {
      let last = bucket,
        count = 1;
      while (last.next) {
        last = last.next;
        count++;
      }
      if (this.#set) last.next = node;
      else {
        node.next = bucket;
        this.#buckets[i] = node;
      }
      if (count >= (this.#set ? 8 : 7)) {
        if (this.capacity < 64) this.#grow();
        // A newly crowded ordinary chain has at most eleven members.
        else
          this.#buckets[i] = CrowdedBucket.build(
            this.#buckets[i],
            this.#compare,
          ).next().value;
      }
    }
    this.#members.set(key, node);
    if (this.#set && this.size > this.capacity * 0.75) {
      const turn = this.#grow(execution);
      if (turn) return turn.then(() => node.value);
    }
    return node.value;
  }

  delete(key) {
    this.#check();
    const node = this.#members.get(key);
    if (!node) return false;
    const i = slot(node.spread, this.capacity);
    const bucket = this.#buckets[i];
    if (bucket instanceof CrowdedBucket) this.#buckets[i] = bucket.remove(node);
    else if (node === bucket) this.#buckets[i] = node.next;
    else {
      let before = bucket;
      while (before.next !== node) before = before.next;
      before.next = node.next;
    }
    return this.#members.delete(key);
  }

  /** Select live entries in the current Java traversal order. */
  *selectedKeys(keys, interval) {
    const groups = new Map();
    let remaining = interval;
    const checkpoint = () => {
      if (--remaining) return false;
      remaining = interval;
      this.#check();
      return true;
    };
    for (const key of keys) {
      if (checkpoint()) yield undefined;
      const node = this.#members.get(key);
      if (!node) continue;
      const index = slot(node.spread, this.capacity);
      const bucket = groups.get(index);
      if (bucket) bucket.add(node);
      else groups.set(index, new Set([node]));
    }
    for (const index of selectedBucketOrder([...groups.keys()], checkpoint)) {
      if (index === undefined) {
        yield undefined;
        continue;
      }
      if (checkpoint()) yield undefined;
      const bucket = groups.get(index);
      if (bucket.size === 1) {
        yield bucket.values().next().value.key;
        continue;
      }
      const current = this.#buckets[index];
      if (current instanceof CrowdedBucket) {
        yield* current.selected(bucket, checkpoint);
        continue;
      }
      for (let node = current; node; node = node.next) {
        if (checkpoint()) yield undefined;
        if (bucket.delete(node)) yield node.key;
        if (!bucket.size) break;
      }
    }
  }

  /** Copy these pairs at each Java snapshot boundary. With a positive
   * interval the consumer must also handle undefined cooperation markers. */
  *entries(interval = 0) {
    this.#check();
    let work = 0;
    for (const bucket of this.#buckets) {
      if (++work % 512 === 0) this.#check();
      if (interval && work % interval === 0) yield undefined;
      for (let node = head(bucket); node; node = node.next) {
        if (++work % 512 === 0) this.#check();
        if (interval && work % interval === 0) yield undefined;
        yield [node.key, node.value];
      }
    }
  }
}
