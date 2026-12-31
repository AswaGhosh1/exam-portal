const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// --- DATABASE PATH (Render persistent disk aware) ---
const DB_PATH = process.env.DB_PATH || './exam_portal.db';

// Ensure parent directory exists (important when DB_PATH=/var/data/exam_portal.db)
const dbDir = path.dirname(DB_PATH);
if (dbDir && dbDir !== '.' && !fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

// If the persistent disk is empty (first boot on Render), copy the bundled seed DB if present
if (process.env.DB_PATH && !fs.existsSync(DB_PATH)) {
  const seedPath = path.join(__dirname, 'exam_portal.db');
  if (fs.existsSync(seedPath)) {
    try {
      fs.copyFileSync(seedPath, DB_PATH);
      console.log('📦 Seeded production DB from bundled exam_portal.db');
    } catch (e) {
      console.warn('⚠️ Could not copy seed DB:', e.message);
    }
  }
}

const db = new sqlite3.Database(DB_PATH, (err) => {
  if (err) console.error('Database opening error: ', err);
  else console.log('✅ Connected to SQLite database at:', DB_PATH);
});

db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS batches (id TEXT PRIMARY KEY, name TEXT UNIQUE)`);
  db.run(`CREATE TABLE IF NOT EXISTS students (id TEXT PRIMARY KEY, name TEXT, username TEXT UNIQUE, password TEXT, phone TEXT, batch_id TEXT, addedAt TEXT)`);
  db.run(`CREATE TABLE IF NOT EXISTS faculty_accounts (id TEXT PRIMARY KEY, name TEXT, username TEXT UNIQUE, password TEXT)`);
  db.run(`CREATE TABLE IF NOT EXISTS exams (id TEXT PRIMARY KEY, code TEXT, title TEXT, subject TEXT, batch_id TEXT, scheduledAt TEXT, durationMins INTEGER, totalQuestions INTEGER, correctAnswers TEXT, fileName TEXT, fileType TEXT, notified INTEGER, createdAt TEXT)`);
  db.run(`CREATE TABLE IF NOT EXISTS exam_questions (id INTEGER PRIMARY KEY AUTOINCREMENT, exam_id TEXT, question_number INTEGER, question_text TEXT, options TEXT, correct_answer INTEGER)`);
  db.run(`CREATE TABLE IF NOT EXISTS results (id TEXT PRIMARY KEY, exam_id TEXT, exam_title TEXT, student_id TEXT, student_name TEXT, score INTEGER, total INTEGER, submitted_at TEXT, question_results TEXT)`);

  db.all("PRAGMA table_info(students)", (err, rows) => {
    if (rows && !rows.some(r => r.name === 'batch_id')) {
      db.run(`ALTER TABLE students ADD COLUMN batch_id TEXT`);
    }
  });

  db.all("PRAGMA table_info(exams)", (err, rows) => {
    if (rows && !rows.some(r => r.name === 'batch_id')) {
      db.run(`ALTER TABLE exams ADD COLUMN batch_id TEXT`);
    }
  });

  db.get("SELECT count(*) as count FROM faculty_accounts", (err, row) => {
    if (row && row.count === 0) {
      db.run(`INSERT INTO faculty_accounts (id, name, username, password) VALUES ('faculty_001', 'Test Faculty', 'testfaculty', 'faculty123')`);
    }
  });
});

// --- AUTH ---
app.post('/api/login', (req, res) => {
  const { role, username, password } = req.body;

  if (role === 'admin') {
    if (username === 'god' && password === 'admin123') {
      return res.json({ success: true, user: { id: 'god', name: 'God Admin', role: 'admin', username: 'god' } });
    }
    return res.status(401).json({ error: 'Invalid Admin credentials' });
  }

  const table = role === 'faculty' ? 'faculty_accounts' : 'students';
  db.get(`SELECT * FROM ${table} WHERE username = ?`, [username.toLowerCase()], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!row) return res.status(404).json({ error: 'User not found' });
    if (row.password !== password) return res.status(401).json({ error: 'Incorrect password' });
    res.json({ success: true, user: { id: row.id, name: row.name, role, username: row.username, batch_id: row.batch_id } });
  });
});

// --- BATCHES ---
app.get('/api/batches', (req, res) => { db.all("SELECT * FROM batches", [], (err, rows) => { res.json(rows); }); });
app.post('/api/batches', (req, res) => {
  const { id, name } = req.body;
  db.run(`INSERT INTO batches (id, name) VALUES (?, ?)`, [id, name], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});
app.delete('/api/batches/:id', (req, res) => {
  db.run(`DELETE FROM batches WHERE id = ?`, req.params.id, function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});

// --- FACULTY ---
app.get('/api/faculty', (req, res) => { db.all("SELECT * FROM faculty_accounts", [], (err, rows) => { res.json(rows); }); });
app.post('/api/faculty', (req, res) => {
  const { id, name, username, password } = req.body;
  db.run(`INSERT INTO faculty_accounts (id, name, username, password) VALUES (?, ?, ?, ?)`, [id, name, username.toLowerCase(), password], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});
app.put('/api/faculty/:id', (req, res) => {
  const { name, username, password } = req.body;
  db.run(`UPDATE faculty_accounts SET name = ?, username = ?, password = ? WHERE id = ?`, [name, username.toLowerCase(), password, req.params.id], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});
app.delete('/api/faculty/:id', (req, res) => {
  db.run(`DELETE FROM faculty_accounts WHERE id = ?`, req.params.id, function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});

// --- STUDENTS ---
app.get('/api/students', (req, res) => { db.all("SELECT * FROM students", [], (err, rows) => { res.json(rows); }); });
app.post('/api/students', (req, res) => {
  const { id, name, username, phone, password, batch_id, addedAt } = req.body;
  db.run(`INSERT INTO students (id, name, username, phone, password, batch_id, addedAt) VALUES (?, ?, ?, ?, ?, ?, ?)`, [id, name, username.toLowerCase(), phone, password, batch_id, addedAt], function(err) {
    if (err) {
      if (err.message.includes('UNIQUE')) return res.status(400).json({ error: 'Username already exists.' });
      return res.status(500).json({ error: err.message });
    }
    res.json({ success: true });
  });
});
app.put('/api/students/:id', (req, res) => {
  const { name, username, phone, password, batch_id } = req.body;
  db.run(`UPDATE students SET name = ?, username = ?, phone = ?, password = ?, batch_id = ? WHERE id = ?`, [name, username.toLowerCase(), phone, password, batch_id, req.params.id], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});
app.delete('/api/students/:id', (req, res) => {
  db.run(`DELETE FROM students WHERE id = ?`, req.params.id, function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});

// --- EXAMS & QUESTIONS ---
app.get('/api/exams', (req, res) => {
  db.all("SELECT * FROM exams", [], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    const formatted = rows.map(r => ({ ...r, correctAnswers: JSON.parse(r.correctAnswers || '[]') }));
    res.json(formatted);
  });
});

app.post('/api/exams', (req, res) => {
  const { id, code, title, subject, batch_id, scheduledAt, durationMins, totalQuestions, correctAnswers, fileName, fileType, createdAt, questions } = req.body;

  db.serialize(() => {
    db.run("BEGIN TRANSACTION");

    const examSql = `INSERT INTO exams (id, code, title, subject, batch_id, scheduledAt, durationMins, totalQuestions, correctAnswers, fileName, fileType, notified, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`;
    db.run(examSql, [id, code, title, subject, batch_id, scheduledAt, durationMins, totalQuestions, JSON.stringify(correctAnswers), fileName, fileType, createdAt], function(err) {
      if (err) {
        db.run("ROLLBACK");
        return res.status(500).json({ error: err.message });
      }

      const qSql = `INSERT INTO exam_questions (exam_id, question_number, question_text, options, correct_answer) VALUES (?, ?, ?, ?, ?)`;
      const stmt = db.prepare(qSql);

      let hasError = false;
      questions.forEach((q, i) => {
        stmt.run(id, i + 1, q.text, JSON.stringify(q.options), correctAnswers[i], (err) => {
          if (err && !hasError) hasError = true;
        });
      });

      stmt.finalize((err) => {
        if (err || hasError) {
          db.run("ROLLBACK");
          return res.status(500).json({ error: "Failed to save questions." });
        }
        db.run("COMMIT");
        res.json({ success: true });
      });
    });
  });
});

app.put('/api/exams/:id', (req, res) => {
  const { title, subject, batch_id, scheduledAt, durationMins } = req.body;
  db.run(`UPDATE exams SET title = ?, subject = ?, batch_id = ?, scheduledAt = ?, durationMins = ? WHERE id = ?`, [title, subject, batch_id, scheduledAt, durationMins, req.params.id], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});
app.delete('/api/exams/:id', (req, res) => {
  db.run(`DELETE FROM exams WHERE id = ?`, req.params.id, function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});
app.get('/api/exams/:id/questions', (req, res) => {
  db.all(`SELECT * FROM exam_questions WHERE exam_id = ? ORDER BY question_number`, [req.params.id], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    const formatted = rows.map(r => ({ ...r, options: JSON.parse(r.options || '[]') }));
    res.json(formatted);
  });
});

// --- RESULTS ---
app.get('/api/results', (req, res) => {
  db.all("SELECT * FROM results", [], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    const formatted = rows.map(r => ({ ...r, questionResults: JSON.parse(r.question_results || '[]') }));
    res.json(formatted);
  });
});
app.post('/api/results', (req, res) => {
  const { id, examId, examTitle, studentId, studentName, score, total, submittedAt, questionResults } = req.body;
  db.run(`INSERT INTO results (id, exam_id, exam_title, student_id, student_name, score, total, submitted_at, question_results) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [id, examId, examTitle, studentId, studentName, score, total, submittedAt, JSON.stringify(questionResults)], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});
app.put('/api/results/:id', (req, res) => {
  const { score, total } = req.body;
  db.run(`UPDATE results SET score = ?, total = ? WHERE id = ?`, [score, total, req.params.id], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});
app.delete('/api/results/:id', (req, res) => {
  db.run(`DELETE FROM results WHERE id = ?`, req.params.id, function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});

app.get(/^\/(?!api).*/, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 SQL Backend running on port ${PORT}`);
});
