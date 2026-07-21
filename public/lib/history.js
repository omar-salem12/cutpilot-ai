import { applyOperations } from './edl-engine.js';

export class EdlHistory {
  constructor(timeline = []) {
    this.timeline = clone(timeline);
    this.undoStack = [];
    this.redoStack = [];
  }

  reset(timeline = []) {
    this.timeline = clone(timeline);
    this.undoStack = [];
    this.redoStack = [];
    return this.current();
  }

  execute(operations, mediaById, label = 'Edit') {
    const list = Array.isArray(operations) ? operations : [operations];
    const next = applyOperations(this.timeline, list, mediaById);
    this.undoStack.push({ timeline: clone(this.timeline), operations: clone(list), label });
    this.timeline = next;
    this.redoStack = [];
    return this.current();
  }

  undo() {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    this.redoStack.push({ timeline: clone(this.timeline), operations: entry.operations, label: entry.label });
    this.timeline = clone(entry.timeline);
    return this.current();
  }

  redo() {
    const entry = this.redoStack.pop();
    if (!entry) return null;
    this.undoStack.push({ timeline: clone(this.timeline), operations: entry.operations, label: entry.label });
    this.timeline = clone(entry.timeline);
    return this.current();
  }

  current() {
    return clone(this.timeline);
  }

  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
}

function clone(value) {
  return structuredClone(value);
}

