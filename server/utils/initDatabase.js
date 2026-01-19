import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dbPath = path.join(__dirname, '..', 'database.sqlite');
const db = new Database(dbPath);

// WAL Modus für bessere Performance
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export const initDatabase = async () => {
  // Benutzer Tabelle
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT DEFAULT 'student' CHECK(role IN ('student', 'teacher', 'admin')),
      avatar TEXT,
      bio TEXT,
      phone TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_login DATETIME,
      is_online BOOLEAN DEFAULT 0
    )
  `);

  // Kategorien Tabelle
  db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      description TEXT,
      icon TEXT,
      color TEXT DEFAULT '#3B82F6',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Kurse Tabelle
  db.exec(`
    CREATE TABLE IF NOT EXISTS courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT,
      category_id INTEGER,
      teacher_id INTEGER,
      thumbnail TEXT,
      level TEXT DEFAULT 'beginner' CHECK(level IN ('beginner', 'intermediate', 'advanced')),
      duration INTEGER DEFAULT 0,
      is_published BOOLEAN DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (category_id) REFERENCES categories(id),
      FOREIGN KEY (teacher_id) REFERENCES users(id)
    )
  `);

  // Videos Tabelle
  db.exec(`
    CREATE TABLE IF NOT EXISTS videos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      youtube_id TEXT,
      video_url TEXT,
      duration INTEGER DEFAULT 0,
      order_index INTEGER DEFAULT 0,
      is_published BOOLEAN DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
    )
  `);

  // Video-Fortschritt Tabelle
  db.exec(`
    CREATE TABLE IF NOT EXISTS video_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      video_id INTEGER NOT NULL,
      watched_seconds INTEGER DEFAULT 0,
      total_seconds INTEGER DEFAULT 0,
      is_completed BOOLEAN DEFAULT 0,
      last_watched DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE,
      UNIQUE(user_id, video_id)
    )
  `);

  // Chat-Räume Tabelle
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT DEFAULT 'group' CHECK(type IN ('private', 'group', 'course')),
      course_id INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
    )
  `);

  // Chat-Raum Mitglieder
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_room_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES chat_rooms(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(room_id, user_id)
    )
  `);

  // Chat-Nachrichten Tabelle
  db.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      content TEXT NOT NULL,
      type TEXT DEFAULT 'text' CHECK(type IN ('text', 'file', 'image', 'system')),
      file_url TEXT,
      file_name TEXT,
      is_read BOOLEAN DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES chat_rooms(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // Kurs-Einschreibungen
  db.exec(`
    CREATE TABLE IF NOT EXISTS enrollments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      course_id INTEGER NOT NULL,
      enrolled_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      completed_at DATETIME,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
      UNIQUE(user_id, course_id)
    )
  `);

  // Quiz Tabelle
  db.exec(`
    CREATE TABLE IF NOT EXISTS quizzes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      video_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
    )
  `);

  // Quiz Fragen
  db.exec(`
    CREATE TABLE IF NOT EXISTS quiz_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quiz_id INTEGER NOT NULL,
      question TEXT NOT NULL,
      options TEXT NOT NULL,
      correct_answer INTEGER NOT NULL,
      order_index INTEGER DEFAULT 0,
      FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
    )
  `);

  // Quiz Ergebnisse
  db.exec(`
    CREATE TABLE IF NOT EXISTS quiz_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      quiz_id INTEGER NOT NULL,
      score INTEGER NOT NULL,
      max_score INTEGER NOT NULL,
      answers TEXT,
      completed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
    )
  `);

  // Indizes für bessere Performance
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_videos_course ON videos(course_id);
    CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room_id);
    CREATE INDEX IF NOT EXISTS idx_messages_user ON messages(user_id);
    CREATE INDEX IF NOT EXISTS idx_progress_user ON video_progress(user_id);
    CREATE INDEX IF NOT EXISTS idx_enrollments_user ON enrollments(user_id);
    CREATE INDEX IF NOT EXISTS idx_enrollments_course ON enrollments(course_id);
  `);

  // Demo-Daten einfügen wenn leer
  await seedDemoData();
};

const seedDemoData = async () => {
  const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get();

  if (userCount.count === 0) {
    console.log('📦 Füge Demo-Daten ein...');

    // Demo-Benutzer
    const hashedPassword = await bcrypt.hash('123456', 10);

    const insertUser = db.prepare(`
      INSERT INTO users (email, password, name, role, avatar, bio)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    insertUser.run('admin@kursapp.de', hashedPassword, 'Administrator', 'admin', null, 'System Administrator');
    insertUser.run('lehrer@example.com', hashedPassword, 'Max Mustermann', 'teacher', null, 'Erfahrener Mathematik- und Physiklehrer mit 10 Jahren Erfahrung.');
    insertUser.run('schueler@example.com', hashedPassword, 'Anna Schmidt', 'student', null, 'Schülerin der 11. Klasse');
    insertUser.run('maria@example.com', hashedPassword, 'Maria Weber', 'student', null, 'Interessiert an Naturwissenschaften');

    // Kategorien
    const insertCategory = db.prepare(`
      INSERT INTO categories (name, description, icon, color)
      VALUES (?, ?, ?, ?)
    `);

    const categories = [
      ['Mathematik', 'Algebra, Geometrie, Analysis und mehr', 'Calculator', '#3B82F6'],
      ['Physik', 'Mechanik, Elektromagnetismus, Thermodynamik', 'Atom', '#8B5CF6'],
      ['Chemie', 'Organische und Anorganische Chemie', 'FlaskConical', '#10B981'],
      ['Biologie', 'Zellbiologie, Genetik, Evolution', 'Leaf', '#22C55E'],
      ['Deutsch', 'Grammatik, Literatur, Aufsätze', 'BookOpen', '#F59E0B'],
      ['Englisch', 'Grammatik, Vokabular, Business English', 'Globe', '#EF4444'],
      ['Informatik', 'Programmierung, Algorithmen, Datenstrukturen', 'Code', '#06B6D4'],
      ['Geschichte', 'Weltgeschichte, Deutsche Geschichte', 'Landmark', '#EC4899']
    ];

    categories.forEach(cat => insertCategory.run(...cat));

    // Kurse
    const insertCourse = db.prepare(`
      INSERT INTO courses (title, description, category_id, teacher_id, level, duration)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const courses = [
      ['Grundlagen der Algebra', 'Lernen Sie die fundamentalen Konzepte der Algebra', 1, 2, 'beginner', 120],
      ['Lineare Funktionen', 'Alles über lineare Gleichungen und Graphen', 1, 2, 'beginner', 90],
      ['Quadratische Gleichungen', 'Lösung und Anwendung quadratischer Gleichungen', 1, 2, 'intermediate', 150],
      ['Mechanik Grundlagen', 'Einführung in die Newtonsche Mechanik', 2, 2, 'beginner', 180],
      ['Elektrizitätslehre', 'Strom, Spannung und Widerstand verstehen', 2, 2, 'intermediate', 200],
      ['Organische Chemie Basics', 'Grundlagen der organischen Verbindungen', 3, 2, 'beginner', 160],
      ['Zellbiologie', 'Der Aufbau und die Funktion von Zellen', 4, 2, 'beginner', 140],
      ['Deutsche Grammatik', 'Satzbau, Zeitformen und mehr', 5, 2, 'beginner', 100],
      ['Business English', 'Englisch für den Beruf', 6, 2, 'intermediate', 180],
      ['Python Programmierung', 'Programmieren lernen mit Python', 7, 2, 'beginner', 300]
    ];

    courses.forEach(course => insertCourse.run(...course));

    // Videos
    const insertVideo = db.prepare(`
      INSERT INTO videos (course_id, title, description, youtube_id, duration, order_index)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const videos = [
      // Algebra Kurs
      [1, 'Was ist Algebra?', 'Einführung in die Welt der Algebra', 'dQw4w9WgXcQ', 600, 1],
      [1, 'Variablen und Terme', 'Grundlegende Konzepte verstehen', 'L_jWHffIx5E', 720, 2],
      [1, 'Einfache Gleichungen lösen', 'Schritt für Schritt Anleitung', 'fJ9rUzIMcZQ', 840, 3],

      // Lineare Funktionen
      [2, 'Was sind Funktionen?', 'Definition und Grundlagen', 'dQw4w9WgXcQ', 540, 1],
      [2, 'Lineare Funktionen zeichnen', 'Graphen erstellen und verstehen', 'L_jWHffIx5E', 660, 2],

      // Mechanik
      [4, 'Die Newtonschen Gesetze', 'Grundlagen der Bewegung', 'fJ9rUzIMcZQ', 900, 1],
      [4, 'Kraft und Masse', 'Zusammenhänge verstehen', 'dQw4w9WgXcQ', 780, 2],
      [4, 'Beschleunigung berechnen', 'Praktische Übungen', 'L_jWHffIx5E', 840, 3],

      // Python Kurs
      [10, 'Python installieren', 'Entwicklungsumgebung einrichten', 'rfscVS0vtbw', 480, 1],
      [10, 'Variablen und Datentypen', 'Grundlagen der Programmierung', 'kqtD5dpn9C8', 720, 2],
      [10, 'If-Statements', 'Bedingte Anweisungen', 'DZwmZ8Usvnk', 600, 3],
      [10, 'Schleifen in Python', 'For und While Loops', '6iF8Xb7Z3wQ', 840, 4]
    ];

    videos.forEach(video => insertVideo.run(...video));

    // Allgemeiner Chat-Raum
    db.prepare(`INSERT INTO chat_rooms (name, type) VALUES (?, ?)`).run('Allgemeiner Chat', 'group');

    // Alle Benutzer zum allgemeinen Chat hinzufügen
    const users = db.prepare('SELECT id FROM users').all();
    const insertMember = db.prepare('INSERT INTO chat_room_members (room_id, user_id) VALUES (?, ?)');
    users.forEach(user => insertMember.run(1, user.id));

    // Demo-Nachrichten
    const insertMessage = db.prepare(`
      INSERT INTO messages (room_id, user_id, content, type)
      VALUES (?, ?, ?, ?)
    `);

    insertMessage.run(1, 2, 'Willkommen in der KursApp! Bei Fragen einfach hier schreiben.', 'text');
    insertMessage.run(1, 3, 'Danke! Freue mich auf die Kurse!', 'text');
    insertMessage.run(1, 4, 'Hallo zusammen! 👋', 'text');

    // Einschreibungen
    const insertEnrollment = db.prepare('INSERT INTO enrollments (user_id, course_id) VALUES (?, ?)');
    insertEnrollment.run(3, 1);
    insertEnrollment.run(3, 4);
    insertEnrollment.run(3, 10);
    insertEnrollment.run(4, 1);
    insertEnrollment.run(4, 3);

    console.log('✅ Demo-Daten erfolgreich eingefügt');
  }
};

export default db;
