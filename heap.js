/**
 * heap.js
 * --------------------------------------------------------------------------
 * Real Binary Min-Heap Priority Queue implementation.
 * Priority formula: priority = 100 - fillLevel
 * Smallest priority value (fullest bin) sits at the root (index 0).
 */

class MinHeap {
  constructor() {
    this.heap = [];
    this.operationLog = [];
  }

  /**
   * Computes heap priority key from fill percentage.
   * Fullest bins yield the smallest priority numbers.
   */
  static computePriority(fillLevel) {
    const clamped = Math.max(0, Math.min(100, Number(fillLevel) || 0));
    return Number((100 - clamped).toFixed(2));
  }

  /** Returns number of elements currently in the heap. */
  size() {
    return this.heap.length;
  }

  /** Returns true if heap is empty. */
  isEmpty() {
    return this.heap.length === 0;
  }

  /** Returns the minimum-priority element (fullest bin) without removing it. */
  peek() {
    return this.heap.length > 0 ? this.heap[0] : null;
  }

  /** Clears all nodes from the heap. */
  clear() {
    this.heap = [];
    this._log('CLEAR: Emptied Min-Heap queue.');
  }

  /** Returns shallow copy of internal heap array (level-order representation). */
  toArray() {
    return this.heap.map((node) => ({ ...node }));
  }

  /**
   * Inserts a bin node into the heap and restores the Min-Heap invariant
   * via heapifyUp().
   */
  insert(binItem) {
    const fill = Number(binItem.currentFill ?? binItem.fillLevel ?? 0);
    const priority = MinHeap.computePriority(fill);
    const node = {
      binId: binItem.binId,
      zone: binItem.zone || 'Unknown Zone',
      currentFill: Number(fill.toFixed(1)),
      priority,
      timeToFull: binItem.timeToFull ?? Infinity,
      status: binItem.status || (fill >= 80 ? 'DISPATCH_NOW' : fill >= 60 ? 'SCHEDULE_NEXT_SHIFT' : 'STANDBY')
    };

    this.heap.push(node);
    const insertedIndex = this.heap.length - 1;
    const swaps = this.heapifyUp(insertedIndex);
    this._log(`INSERT ${node.binId} (fill ${node.currentFill}%, priority ${node.priority}) -> heapifyUp (${swaps} swap${swaps === 1 ? '' : 's'})`);
    return node;
  }

  /**
   * Removes and returns the minimum-priority element (fullest bin),
   * then restores the heap property via heapifyDown().
   */
  extractMin() {
    if (this.heap.length === 0) return null;
    if (this.heap.length === 1) {
      const only = this.heap.pop();
      this._log(`EXTRACT_MIN ${only.binId} (priority ${only.priority}) — heap now empty.`);
      return only;
    }

    const minNode = this.heap[0];
    this.heap[0] = this.heap.pop();
    const swaps = this.heapifyDown(0);
    this._log(`EXTRACT_MIN ${minNode.binId} (fill ${minNode.currentFill}%, priority ${minNode.priority}) -> heapifyDown (${swaps} swap${swaps === 1 ? '' : 's'})`);
    return minNode;
  }

  /**
   * Bubbles a node upward from `index` while its priority is smaller
   * than its parent's priority.
   */
  heapifyUp(index) {
    let idx = index;
    let swapCount = 0;

    while (idx > 0) {
      const parentIdx = Math.floor((idx - 1) / 2);
      if (this._compare(this.heap[idx], this.heap[parentIdx]) < 0) {
        this._swap(idx, parentIdx);
        idx = parentIdx;
        swapCount++;
      } else {
        break;
      }
    }

    return swapCount;
  }

  /**
   * Sinks a node downward from `index` until both children have
   * priority greater than or equal to the node's priority.
   */
  heapifyDown(index) {
    let idx = index;
    let swapCount = 0;
    const length = this.heap.length;

    while (true) {
      const leftIdx = 2 * idx + 1;
      const rightIdx = 2 * idx + 2;
      let smallestIdx = idx;

      if (leftIdx < length && this._compare(this.heap[leftIdx], this.heap[smallestIdx]) < 0) {
        smallestIdx = leftIdx;
      }
      if (rightIdx < length && this._compare(this.heap[rightIdx], this.heap[smallestIdx]) < 0) {
        smallestIdx = rightIdx;
      }

      if (smallestIdx !== idx) {
        this._swap(idx, smallestIdx);
        idx = smallestIdx;
        swapCount++;
      } else {
        break;
      }
    }

    return swapCount;
  }

  /**
   * Rebuilds the heap from an array of SmartBin instances/objects.
   */
  buildFromBins(bins) {
    this.heap = [];
    this.operationLog = [];
    bins.forEach((bin) => this.insert(bin));
    this._log(`REBUILD_COMPLETE: Heap contains ${this.size()} bins (top: ${this.peek()?.binId || 'None'}).`);
  }

  /**
   * Returns a non-destructive prioritized snapshot by extracting from a cloned heap
   * (demonstrating heap-ordered extraction without mutating the live heap).
   */
  getOrderedSnapshot() {
    const clone = new MinHeap();
    clone.heap = this.heap.map((item) => ({ ...item }));
    const ordered = [];
    while (!clone.isEmpty()) {
      ordered.push(clone.extractMin());
    }
    return ordered;
  }

  _compare(a, b) {
    if (a.priority !== b.priority) {
      return a.priority - b.priority;
    }
    return (a.timeToFull ?? Infinity) - (b.timeToFull ?? Infinity);
  }

  _swap(i, j) {
    const temp = this.heap[i];
    this.heap[i] = this.heap[j];
    this.heap[j] = temp;
  }

  _log(message) {
    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    this.operationLog.unshift(`[${timestamp}] ${message}`);
    if (this.operationLog.length > 25) {
      this.operationLog.length = 25;
    }
  }
}
