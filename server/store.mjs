import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { sanitizeCourse } from '../src/courses.js';

/**
 * The shared course library: published courses, kept in one JSON file. A course is identified by a hash of its
 * contents, so publishing the same course twice gives the same id (and the same link) rather than a duplicate.
 * Publishers are identified by a private token kept in their browser; only the hash of it is stored, and it is what
 * allows them (and nobody else) to take a course down again.
 */
const MAX_COURSES = 400;
const sha = (s) => createHash('sha256').update(s).digest('hex');

export class CourseStore {
  constructor(file = null, now = () => Date.now()) {
    this.file = file; this.now = now;
    this.items = new Map();
    this.saveTimer = null;
    if (file && existsSync(file)) {
      try { for (const e of JSON.parse(readFileSync(file, 'utf8')).courses || []) this.items.set(e.id, e); } catch { /* start empty */ }
    }
  }

  static idFor(course) { return sha(JSON.stringify(course)).slice(0, 8); }

  summary(e, token) {
    const par = e.course.holes.reduce((a, h) => a + h.par, 0);
    return {
      id: e.id, name: e.course.name, author: e.author, created: e.created, holes: e.course.holes.length, par,
      mine: !!token && sha(token) === e.owner,
    };
  }

  list(token = '') {
    return [...this.items.values()].sort((a, b) => b.created - a.created).map((e) => this.summary(e, token));
  }

  get(id, token = '') {
    const e = this.items.get(id);
    return e ? { ...this.summary(e, token), course: e.course } : null;
  }

  /** Publish a course. Returns the library entry summary; throws on an invalid course. */
  put(rawCourse, author, token) {
    if (!token || String(token).length < 8) throw new Error('Missing publisher token');
    const course = sanitizeCourse(rawCourse);
    const id = CourseStore.idFor(course);
    let e = this.items.get(id);
    if (!e) {
      e = { id, course, author: String(author || 'Anonymous').replace(/[\u0000-\u001f<>&"'`]/g, '').trim().slice(0, 20) || 'Anonymous', created: this.now(), owner: sha(token) };
      this.items.set(id, e);
      while (this.items.size > MAX_COURSES) this.items.delete([...this.items.values()].sort((a, b) => a.created - b.created)[0].id);
      this.scheduleSave();
    }
    return this.summary(e, token);
  }

  remove(id, token) {
    const e = this.items.get(id);
    if (!e) return 'missing';
    if (!token || sha(token) !== e.owner) return 'forbidden';
    this.items.delete(id);
    this.scheduleSave();
    return 'ok';
  }

  scheduleSave() {
    if (!this.file) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), 400);
    this.saveTimer.unref?.();
  }

  flush() {
    if (!this.file) return;
    clearTimeout(this.saveTimer);
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    writeFileSync(tmp, JSON.stringify({ courses: [...this.items.values()] }));
    renameSync(tmp, this.file);                      // never leave a half-written library behind
  }
}
