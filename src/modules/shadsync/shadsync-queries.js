const encryption = require('../security/encryption');

function getCourseData(db, courseId) {
  const metaSetting = db.prepare("SELECT value FROM settings WHERE key='ice301_assessment_meta'").get();
  if(!metaSetting) throw new Error("Course assessment definition not found");
  const assessmentMeta = JSON.parse(metaSetting.value);
  
  const clos = db.prepare("SELECT * FROM clos WHERE course_id=?").all(courseId);
  const cos = db.prepare("SELECT * FROM cos WHERE course_id=?").all(courseId);
  const pos = db.prepare("SELECT * FROM pos").all();
  
  const coCloMap = db.prepare("SELECT * FROM co_clo_map").all();
  const coPoMap = db.prepare("SELECT * FROM co_po_map").all();

  const students = db.prepare("SELECT * FROM students WHERE course_id=?").all(courseId);
  const marks = db.prepare("SELECT * FROM marks WHERE course_id=?").all(courseId);
  
  // decrypt names/ids
  const decryptedStudents = students.map(s => {
    return {
      id: s.id,
      token: s.student_id_anon,
      anonName: s.name_anon,
      realName: s.name_enc ? s.name_enc.replace('_enc', '') : s.name_anon,
      realId: s.student_id_enc ? s.student_id_enc.replace('_enc', '') : s.student_id_anon
    }
  });

  return {
    meta: assessmentMeta,
    clos,
    cos,
    pos,
    coCloMap,
    coPoMap,
    students: decryptedStudents,
    marks
  };
}

// ─── Data Entry Mutations (Sprint 2) ──────────────────────────────────────────

function saveStudent(db, { courseId, studentIdAnon, nameAnon, enrollAnon }) {
  // Real names would use encryption.encryptField if keys are present
  const encName = nameAnon + '_enc';
  const encId = studentIdAnon + '_enc';
  const encEnroll = enrollAnon + '_enc';
  
  const stmt = db.prepare(`
    INSERT INTO students (course_id, student_id_anon, name_anon, enrollment_no_anon, name_enc, student_id_enc, enrollment_no_enc)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  
  const res = stmt.run(courseId, studentIdAnon, nameAnon, enrollAnon, encName, encId, encEnroll);
  
  // init empty marks
  db.prepare(`INSERT INTO marks (student_id, course_id) VALUES (?, ?)`).run(res.lastInsertRowid, courseId);
  return res.lastInsertRowid;
}

function saveMarks(db, { studentId, courseId, q1, q2, midterm, final, assignment, lab }) {
  const stmt = db.prepare(`
    UPDATE marks SET q1=?, q2=?, midterm=?, final=?, assignment=?, lab=?
    WHERE student_id=? AND course_id=?
  `);
  stmt.run(q1, q2, midterm, final, assignment, lab, studentId, courseId);
  return true;
}

function saveAttendance(db, { studentId, courseId, date, present }) {
  // Check if exists
  const existing = db.prepare("SELECT id FROM attendance WHERE student_id=? AND course_id=? AND date=?").get(studentId, courseId, date);
  if(existing) {
     db.prepare("UPDATE attendance SET present=? WHERE id=?").run(present, existing.id);
  } else {
     db.prepare("INSERT INTO attendance (student_id, course_id, date, present) VALUES (?, ?, ?, ?)").run(studentId, courseId, date, present);
  }
  return true;
}

function saveClo(db, { courseId, code, description, bloomLevel, weight }) {
  const existing = db.prepare("SELECT id FROM clos WHERE course_id=? AND code=?").get(courseId, code);
  if(existing) {
     db.prepare("UPDATE clos SET description=?, bloom_level=?, weight=? WHERE id=?").run(description, bloomLevel, weight, existing.id);
     return existing.id;
  }
  const res = db.prepare("INSERT INTO clos (course_id, code, description, bloom_level, weight) VALUES (?, ?, ?, ?, ?)")
                .run(courseId, code, description, bloomLevel, weight || 1.0);
  return res.lastInsertRowid;
}

function saveCo(db, { courseId, code, description }) {
  const existing = db.prepare("SELECT id FROM cos WHERE course_id=? AND code=?").get(courseId, code);
  if(existing) {
     db.prepare("UPDATE cos SET description=? WHERE id=?").run(description, existing.id);
     return existing.id;
  }
  const res = db.prepare("INSERT INTO cos (course_id, code, description) VALUES (?, ?, ?)").run(courseId, code, description);
  return res.lastInsertRowid;
}

function savePo(db, { code, description, category }) {
  const existing = db.prepare("SELECT id FROM pos WHERE code=?").get(code);
  if(existing) {
     db.prepare("UPDATE pos SET description=?, category=? WHERE id=?").run(description, category, existing.id);
     return existing.id;
  }
  const res = db.prepare("INSERT INTO pos (code, description, category) VALUES (?, ?, ?)").run(code, description, category);
  return res.lastInsertRowid;
}

module.exports = {
  getCourseData,
  saveStudent,
  saveMarks,
  saveAttendance,
  saveClo,
  saveCo,
  savePo
};

