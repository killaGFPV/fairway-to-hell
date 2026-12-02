import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { cleanRecord, newCourseRecords, addRun, viewOf, leadersOf } from '../src/records.js';
import { cleanText } from '../src/courses.js';

/**
 * The online leaderboards: every course's records (see src/records.js), kept in one JSON file next to the course library.
 * Anyone can post a finished round, so it is an honour system: the server checks that a record is plausible (the numbers add up, the
 * time is possible, the sizes are sane) and rate-limits posting, but cannot prove a round was played.
 */
const MAX_COURSES = 300;               // course boards kept; the least recently played are dropped beyond this

export class RecordStore {
  constructor(file = null, now = () => Date.now()) {
    this.file = file; this.now = now;
    this.courses = new Map();
    this.saveTimer = null;
    if (file && existsSync(file)) {
      try { for (const c of JSON.parse(readFileSync(file, 'utf8')).courses || []) this.courses.set(c.key, c); } catch { /* start empty */ }
    }
  }

  /** Courses that have records, most recently played first, each with the holder of every board. */
  list() {
    return [...this.courses.values()].sort((a, b) => b.updated - a.updated).map((c) => ({ key: c.key, name: c.name, holes: c.holes, par: c.par, runs: c.runs, players: Object.keys(c.players).length, leaders: leadersOf(c) }));
  }

  get(key) { const c = this.courses.get(key); return c ? viewOf(c) : null; }

  /** Post a round. `course` = { key, name, holes, par }. Returns { improved, holes, ranks }; throws on anything invalid. */
  add(course, raw) {
    if (!course || !/^[0-9a-f]{8}$/.test(String(course.key))) throw new Error('Invalid course');
    const now = this.now();
    const rec = cleanRecord(raw, now);
    const holes = Number(course.holes);
    if (!Number.isInteger(holes) || holes !== rec.perHole.length) throw new Error('The round does not match the course');
    let cr = this.courses.get(course.key);
    if (!cr) {
      const par = Number(course.par);
      if (!Number.isInteger(par) || par !== rec.par) throw new Error('The par does not match the course');
      cr = newCourseRecords({ key: course.key, name: cleanText(course.name, 40) || 'Course', holes, par }, now);
      this.courses.set(cr.key, cr);
      while (this.courses.size > MAX_COURSES) this.courses.delete([...this.courses.values()].sort((a, b) => a.updated - b.updated)[0].key);
    } else if (cr.holes !== holes || cr.par !== rec.par) throw new Error('The round does not match the course');
    const out = addRun(cr, rec, now);
    this.scheduleSave();
    return out;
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
    writeFileSync(tmp, JSON.stringify({ courses: [...this.courses.values()] }));
    renameSync(tmp, this.file);
  }
}
